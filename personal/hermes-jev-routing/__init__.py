"""Hermes plugin. Shadow by default.

In auto mode the personal edition reaches the cached agent and calls
switch_model before the client sends. A tier listed in confirm.tiers is not
switched. llm_request can still rewrite the model id when the pick stays on
the provider already bound to the turn.
"""

from __future__ import annotations

import logging
import os
import time
from pathlib import Path

try:
    from .config import load_router_config, models_from_config
    from .decide import Analysis, Decision, decide, same_provider_rewrite
    from .jev import JevError, classify
    from .choice import decision_for_target, parse_confirm_choice, target_for_choice
    from .availability import live_models, priced_current
    from .commands import explain, revert_target, spend_lines
    from .hold import action_glyph, hold_for_approval, request_hold, should_hold_send, sticky_keep
    from .ledger import load_ledger, record_cost, record_jev, save_ledger, spend_snapshot, state_path, usage_cost
    from .notice import publish_route, route_payload
    from .quota import codex_eligibility
    from .quota_live import read_codex_remaining
    from .settings_override import apply_setting_overrides, present_settings
    from .skip import should_skip
    from .switch import current_model, find_live_agent, maybe_switch, tier_index_for
except ImportError:
    from config import load_router_config, models_from_config
    from decide import Analysis, Decision, decide, same_provider_rewrite
    from jev import JevError, classify
    from choice import decision_for_target, parse_confirm_choice, target_for_choice
    from availability import live_models, priced_current
    from commands import explain, revert_target, spend_lines
    from hold import action_glyph, hold_for_approval, request_hold, should_hold_send, sticky_keep
    from ledger import load_ledger, record_cost, record_jev, save_ledger, spend_snapshot, state_path, usage_cost
    from notice import publish_route, route_payload
    from quota import codex_eligibility
    from quota_live import read_codex_remaining
    from settings_override import apply_setting_overrides, present_settings
    from skip import should_skip
    from switch import current_model, find_live_agent, maybe_switch, tier_index_for

logger = logging.getLogger(__name__)

_LAST: dict[str, object] = {"mode": "shadow"}
_LOADED: dict[str, object] = {}
_CTX = None
_SESSIONS: dict[str, dict[str, object]] = {}
SESSION_LIMIT = 64
# Turn facts copied into the owning session. Overrides (mode, enabled, budget
# caps) are never copied: they belong to the command that set them.
_TURN_KEYS = ("decision", "blocked", "applied", "prompt", "previous", "analysis", "notes")


def _trim_sessions() -> None:
    while len(_SESSIONS) > SESSION_LIMIT:
        oldest = min(_SESSIONS, key=lambda key: float(_SESSIONS[key].get("touched") or 0))
        _SESSIONS.pop(oldest, None)


def _slot(session_id: object) -> dict[str, object]:
    """Overrides and last routed turn for one session, capped in size."""
    sid = str(session_id or "")
    slot = _SESSIONS.get(sid)
    if slot is None:
        slot = {}
        _SESSIONS[sid] = slot
    slot["touched"] = time.time()
    _trim_sessions()
    return slot


def _mirror_turn(session_id: str) -> None:
    """Copy this turn's facts into the session that owns it, on every exit."""
    slot = _slot(session_id)
    for key in _TURN_KEYS:
        if key in _LAST:
            slot[key] = _LAST[key]


def last_decision() -> dict[str, object]:
    return dict(_LAST)


def _mode(ctx) -> str:
    try:
        mode = str(ctx.get_config("mode", "shadow") or "shadow").strip().lower()
    except Exception:
        mode = "shadow"
    if mode not in {"off", "shadow", "auto", "notify", "confirm"}:
        return "shadow"
    return mode


def _config_path(ctx) -> str:
    try:
        return str(ctx.get_config("config_path", "") or "").strip()
    except Exception:
        return ""


def _load(path: str):
    file = Path(path)
    if not file.is_file():
        return None, None
    stamp = file.stat().st_mtime
    if _LOADED.get("path") == path and _LOADED.get("mtime") == stamp:
        return _LOADED["config"], _LOADED["settings"]
    config, settings = load_router_config(file)
    _LOADED.update(path=path, mtime=stamp, config=config, settings=settings)
    return config, settings


def _cwd(agent) -> str:
    for attr in ("cwd", "working_dir", "workspace"):
        value = str(getattr(agent, attr, "") or "") if agent is not None else ""
        if value:
            return value
    return str(getattr(_CTX, "cwd", "") or "") if _CTX is not None else ""


def _context_tokens(agent, messages=None) -> int | None:
    """Anchored prompt tokens, then the host's own estimate. Never a guess."""
    if agent is not None and isinstance(messages, list) and messages:
        anchor = getattr(agent, "_usage_anchor", None)
        try:
            from agent.usage_anchor import anchored_context_tokens

            anchored = anchored_context_tokens(messages, anchor)
            if isinstance(anchored, int) and anchored > 0:
                return anchored
        except Exception:
            pass
    if agent is not None:
        try:
            from agent.turn_context import _preflight_request_tokens

            system_prompt = str(getattr(agent, "_cached_system_prompt", "") or "")
            estimate = _preflight_request_tokens(agent, list(messages or []), system_prompt)
            if isinstance(estimate, int) and not isinstance(estimate, bool) and estimate > 0:
                return estimate
        except Exception:
            pass
    return None


def _history(messages, turns: int) -> str:
    if not isinstance(messages, list):
        return ""
    lines: list[str] = []
    for message in messages[-max(turns, 0) * 2 :]:
        if not isinstance(message, dict):
            continue
        role = message.get("role")
        content = message.get("content")
        if role in {"user", "assistant"} and isinstance(content, str) and content.strip():
            lines.append(f"{role}: {content.strip()}")
    return "\n".join(lines)[-4000:]


def _budget(config):
    caps = _LAST.get("budget_caps")
    if not isinstance(caps, dict) or not caps:
        return config.budget
    from dataclasses import replace
    return replace(
        config.budget,
        daily_usd=caps.get("daily", config.budget.daily_usd),
        monthly_usd=caps.get("monthly", config.budget.monthly_usd),
    )


def _spend(config):
    path = str(_LAST.get("config_path") or "")
    if not path:
        return None
    try:
        from .decide import Spend
    except ImportError:
        from decide import Spend
    snapshot = spend_snapshot(load_ledger(state_path(path)), _budget(config))
    return Spend(pressure=snapshot.pressure, today=snapshot.today), snapshot


def _remember_route(prompt: str, analysis, decision, notes) -> None:
    _LAST["prompt"] = prompt
    _LAST["analysis"] = analysis
    _LAST["decision"] = decision
    _LAST["notes"] = tuple(notes or ())


def on_post_api_request(**kwargs):
    path = str(_LAST.get("config_path") or "")
    if not path:
        return None
    provider = str(kwargs.get("provider") or "")
    model = str(kwargs.get("response_model") or kwargs.get("model") or "")
    usd = usage_cost(kwargs.get("usage"))
    if usd <= 0 or not model:
        return None
    file = state_path(path)
    ledger = load_ledger(file)
    record_cost(ledger, f"{provider}/{model}" if provider else model, usd)
    save_ledger(file, ledger)
    return None


def on_pre_llm_call(**kwargs):
    session_id = str(kwargs.get("session_id") or "")
    try:
        return _pre_llm_call(**kwargs)
    finally:
        _mirror_turn(session_id)


def _pre_llm_call(**kwargs):
    session_id = str(kwargs.get("session_id") or "")
    # Cron runs have no human to approve a held turn; routing a hold here
    # interrupts the job before it can do any work. Shadow-only on cron.
    if str(kwargs.get("platform") or "").lower() == "cron":
        return None
    if _CTX is not None:
        _LAST["mode"] = _mode(_CTX)
        _LAST["config_path"] = _config_path(_CTX)
    slot = _slot(session_id)
    # A /jev-routing override belongs to the session that asked for it, and it
    # has to survive the config read above, which reset it on every turn.
    if slot.get("mode"):
        _LAST["mode"] = str(slot["mode"])
    if "enabled" in slot:
        _LAST["enabled"] = slot["enabled"]
    else:
        _LAST.pop("enabled", None)
    if isinstance(slot.get("budget_caps"), dict):
        _LAST["budget_caps"] = slot["budget_caps"]
    mode = str(_LAST.get("mode") or "shadow")
    _LAST["session_id"] = session_id
    # Record the prompt up front so /jev-routing why can explain a turn that
    # was skipped or held before any decision was stored.
    _LAST["prompt"] = str(kwargs.get("user_message") or "").strip()
    pending = _LAST.pop("pending_revert", None)
    if isinstance(pending, dict):
        target = revert_target(pending)
        if target is not None:
            maybe_switch(decision_for_target(target), _LAST["session_id"], "auto")
    previous = _LAST.get("decision")
    _LAST["blocked"] = ""
    _LAST["applied"] = ""
    _LAST["decision"] = None
    if mode == "off" or _LAST.get("enabled") is False:
        return None
    path = str(_LAST.get("config_path") or "")
    prompt = str(kwargs.get("user_message") or "").strip()
    if not path or not prompt:
        return None
    try:
        config, settings = _load(path)
        if config is None or settings is None:
            return None
        values = present_settings(_CTX) if _CTX is not None else {}
        config, settings = apply_setting_overrides(config, settings, values)
        if not getattr(config, "enabled", True):
            return None
        choice = parse_confirm_choice(prompt)
        if choice:
            target = target_for_choice(config, choice, previous if isinstance(previous, Decision) else None)
            if target is None:
                _LAST["blocked"] = "kept"
                return None
            picked = decision_for_target(target)
            _LAST["decision"] = picked
            switched = maybe_switch(picked, str(kwargs.get("session_id") or ""), mode)
            if switched == "switched":
                _LAST["applied"] = target.model
            elif switched in {"missing-agent", "switch-failed"}:
                _LAST["blocked"] = switched
            return None
        history = _history(kwargs.get("conversation_history"), settings.history_turns)
        skip = should_skip(prompt, config.min_prompt_chars, bool(history))
        if skip:
            _LAST["blocked"] = f"skip:{skip}"
            return None
        key = os.environ.get(settings.api_key_env, "")
        endpoint = str(values.get("endpoint") or os.environ.get(settings.endpoint_env, "") or settings.endpoint)
        active = str(kwargs.get("model") or "")
        agent = find_live_agent(str(kwargs.get("session_id") or ""))
        current = current_model(agent) if agent is not None else None
        spent = _spend(config)
        context_tokens = _context_tokens(agent, kwargs.get("conversation_history"))
        analysis = classify(
            prompt,
            api_key=key,
            endpoint=endpoint,
            jev_model=settings.jev_model,
            task_kinds=settings.task_kinds,
            timeout_ms=settings.timeout_ms,
            history=history,
            active_model=active,
            cwd=_cwd(agent),
            context_tokens=context_tokens,
            spend=spent[1].as_state() if spent is not None else None,
        )
        file = state_path(path)
        ledger = load_ledger(file)
        record_jev(ledger)
        save_ledger(file, ledger)
        gate = codex_eligibility(config, read_codex_remaining(), now_ms=time.time() * 1000)
        models = live_models(models_from_config(config))
        decision = decide(
            analysis,
            config,
            models,
            context_tokens=context_tokens or 0,
            current_index=tier_index_for(config, current.provider, current.id) if current else None,
            current_model=priced_current(current, models),
            eligibility=gate,
            spend=spent[0] if spent else None,
        )
        _remember_route(prompt, analysis, decision, getattr(decision, "notes", ()) if decision else ())
        _LAST["quota_notes"] = list(getattr(gate, "notes", ()))
        sticky = sticky_keep(config, current, decision)
        changed = current is None or (
            decision is not None
            and (current.provider != decision.target.provider or current.id != decision.target.model)
        )
        hold_confirm = (
            decision is not None
            and changed
            and not sticky
            and (
                mode == "confirm"
                or (decision.tier in set(config.confirm_tiers) and config.confirm_on_timeout != "accept")
            )
            and mode not in {"shadow", "notify", "off"}
        )
        if sticky:
            switched = "same"
            _LAST["blocked"] = "kept"
        elif hold_confirm:
            _LAST["blocked"] = "confirm"
            switched = "skip"
        else:
            switched = maybe_switch(decision, str(kwargs.get("session_id") or ""), mode)
        logger.info(
            "hermes-jev-routing pick %s status=%s",
            getattr(getattr(decision, "target", None), "model", ""),
            switched,
        )
        if switched == "switched":
            if current is not None:
                _LAST["previous"] = {"provider": current.provider, "model": current.id}
            _LAST["applied"] = decision.target.model if decision else ""
        elif switched in {"missing-agent", "switch-failed"}:
            _LAST["blocked"] = switched
        glyph = action_glyph(sticky=sticky, switched=switched, mode=mode)
        status = f"jev {decision.tier}" if decision is not None else "jev"
        if spent is not None and spent[1].pressure > 0:
            status = f"{status} {spent[1].pressure * 100:.0f}%"
        publish_route(route_payload(
            decision, current, config, str(kwargs.get("session_id") or ""), analysis, mode,
            glyph=glyph, prompt=prompt, status=status, held=hold_confirm,
        ))
        if hold_confirm and agent is not None:
            held = hold_for_approval(
                agent, str(_LAST.get("prompt") or prompt), "confirm tier; awaiting approval"
            )
            if held:
                _LAST["blocked"] = "confirm"
                return None
        if should_hold_send(decision, switched, current, gate) and agent is not None:
            held = request_hold(agent, "prompt not sent; current model is quota-ineligible")
            if held:
                _LAST["blocked"] = "quota"
                return None
    except JevError as exc:
        # A missing or rejected key leaves every turn unrouted. One line, no
        # traceback, so a bad credential does not fill the log.
        logger.warning("hermes-jev-routing left the turn unrouted: %s", exc)
    except (OSError, TimeoutError, ValueError):
        logger.warning("hermes-jev-routing left the turn unrouted", exc_info=True)
    return None


def on_llm_request(**kwargs):
    slot = _SESSIONS.get(str(kwargs.get("session_id") or "")) or {}
    mode = str(slot.get("mode") or _LAST.get("mode") or "shadow")
    decision = slot.get("decision") if "decision" in slot else _LAST.get("decision")
    blocked = slot.get("blocked") if "blocked" in slot else _LAST.get("blocked")
    if mode == "off" or not isinstance(decision, Decision) or blocked == "confirm":
        return None
    request = kwargs.get("request") or {}
    bound = str(kwargs.get("provider") or "")
    try:
        rewritten = same_provider_rewrite(request, decision, bound, mode)
    except Exception:
        logger.warning("hermes-jev-routing left the request unchanged", exc_info=True)
        return None
    applied = slot.get("applied") if "applied" in slot else _LAST.get("applied")
    if rewritten is None:
        if mode == "auto" and not decision.held and decision.target.provider != bound and not applied:
            withheld = str(blocked or "cross-provider")
            _LAST["blocked"] = withheld
            if slot:
                slot["blocked"] = withheld
        return None
    _LAST["applied"] = rewritten.get("model")
    if slot:
        slot["applied"] = rewritten.get("model")
    return {
        "request": rewritten,
        "source": "hermes-jev-routing",
        "reason": decision.reason,
    }


def _command(raw: str = "", *, session_id: str = "") -> str:
    slot = _slot(session_id)
    parts = str(raw or "").split()
    head = parts[:1]
    if head == ["suggest"]:
        path = str(_LAST.get("config_path") or "")
        if not path:
            return "hermes-jev-routing suggest: no config path"
        try:
            from .ranking import suggestion_text
        except ImportError:
            from ranking import suggestion_text
        return suggestion_text(path, write="--write" in parts)
    if head == ["on"]:
        slot["enabled"] = True
        return "jev-routing enabled for this session"
    if head == ["off"]:
        slot["enabled"] = False
        return "jev-routing disabled for this session"
    if head == ["mode"]:
        name = (parts[1] if len(parts) > 1 else "").lower()
        if name not in {"auto", "confirm", "notify", "shadow", "off"}:
            return "usage: /jev-routing mode auto|confirm|notify"
        slot["mode"] = name
        return f"jev-routing mode: {name} for this session"
    if head == ["why"]:
        return _dry_route(str(slot.get("prompt") or _LAST.get("prompt") or ""))
    if head == ["route"]:
        return _dry_route(" ".join(parts[1:]))
    if head == ["revert"]:
        return _revert(session_id, slot)
    if head == ["budget"]:
        return _budget_command(parts[1:], slot)
    return _status(slot)


def _dry_route(text: str) -> str:
    prompt = text.strip() or str(_LAST.get("prompt") or "")
    if not prompt:
        return "usage: /jev-routing route <text>"
    path = str(_LAST.get("config_path") or "")
    loaded = _load(path) if path else (None, None)
    config, settings = loaded
    if config is None or settings is None:
        return "hermes-jev-routing route: no config"
    values = present_settings(_CTX) if _CTX is not None else {}
    config, settings = apply_setting_overrides(config, settings, values)
    try:
        key = os.environ.get(settings.api_key_env, "")
        endpoint = str(values.get("endpoint") or os.environ.get(settings.endpoint_env, "") or settings.endpoint)
        analysis = classify(
            prompt,
            api_key=key,
            endpoint=endpoint,
            jev_model=settings.jev_model,
            task_kinds=settings.task_kinds,
            timeout_ms=settings.timeout_ms,
        )
    except (JevError, OSError, TimeoutError, ValueError) as exc:
        return f"hermes-jev-routing route: {exc}"
    spent = _spend(config)
    decision = decide(analysis, config, models_from_config(config), spend=spent[0] if spent else None)
    return explain(analysis, decision, tuple(getattr(decision, "notes", ()) or ()))


def _revert(session_id: str = "", slot: dict[str, object] | None = None) -> str:
    slot = slot if slot is not None else _slot(session_id)
    previous = slot.get("previous") if "previous" in slot else _LAST.get("previous")
    target = revert_target(previous)
    if target is None:
        return "no previous model recorded"
    picked = decision_for_target(target)
    switched = maybe_switch(picked, session_id or str(_LAST.get("session_id") or ""), "auto")
    if switched == "switched":
        _LAST["applied"] = target.model
        slot["applied"] = target.model
        return f"reverted to {target.provider}/{target.model}"
    _LAST["pending_revert"] = {"provider": target.provider, "model": target.model}
    return f"revert to {target.provider}/{target.model} applies on the next send ({switched})"


def _budget_command(parts, slot: dict[str, object] | None = None) -> str:
    if len(parts) < 2 or parts[0] not in {"daily", "monthly"}:
        return "usage: /jev-routing budget daily|monthly <usd>"
    try:
        amount = float(parts[1])
    except ValueError:
        return "usage: /jev-routing budget daily|monthly <usd>"
    if amount <= 0:
        return "usage: /jev-routing budget daily|monthly <usd>"
    caps = dict((slot or {}).get("budget_caps") or _LAST.get("budget_caps") or {})
    caps["daily" if parts[0] == "daily" else "monthly"] = amount
    _LAST["budget_caps"] = caps
    if slot is not None:
        slot["budget_caps"] = caps
    return f"budget {parts[0]} cap: ${amount:.2f} for this session"


def _status(slot: dict[str, object] | None = None) -> str:
    slot = slot or {}
    decision = slot.get("decision") if "decision" in slot else _LAST.get("decision")
    path = str(_LAST.get("config_path") or "")
    loaded = _load(path) if path else (None, None)
    config = loaded[0]
    mode = str(slot.get("mode") or _LAST.get("mode") or "shadow")
    lines = [f"mode: {mode}"]
    if "enabled" in slot:
        lines.append(f"enabled: {'yes' if slot['enabled'] else 'no'} (this session)")
    if config is not None:
        spent = _spend(config)
        if spent is not None:
            lines.append(spend_lines(spent[1]))
        lines.append("routes:")
        for tier, chain in config.routes.items():
            if not chain:
                lines.append(f"  {tier}: (none)")
                continue
            head = chain[0]
            extra = f" (+{len(chain) - 1})" if len(chain) > 1 else ""
            lines.append(f"  {tier}: {head.provider}/{head.model}{extra}")
    if isinstance(decision, Decision):
        lines.append(f"last: {decision.reason} -> {decision.target.provider}/{decision.target.model}")
    else:
        lines.append("last: none")
    blocked = slot.get("blocked") if "blocked" in slot else _LAST.get("blocked")
    if blocked:
        lines.append(f"blocked: {blocked}")
    lines.append("commands: why, route <text>, revert, budget daily|monthly <usd>, suggest [--write]")
    return "\n".join(lines)


def remember(decision: Decision | None, mode: str) -> None:
    _LAST.clear()
    _LAST["mode"] = mode
    if decision is not None:
        _LAST["decision"] = decision


def classify_for_tests(analysis: Analysis, config, models, mode: str, **kwargs) -> Decision | None:
    decision = decide(analysis, config, models, **kwargs)
    remember(decision, mode)
    return decision



def on_session_delete(**kwargs) -> None:
    """A deleted session takes its overrides and its last turn with it."""
    ids = {str(kwargs.get("session_id") or "")}
    ids.update(str(item) for item in (kwargs.get("deleted_ids") or []))
    ids.discard("")
    for sid in ids:
        _SESSIONS.pop(sid, None)


def register(ctx):
    global _CTX
    _CTX = ctx
    _LAST["mode"] = _mode(ctx)
    _LAST["config_path"] = _config_path(ctx)
    ctx.register_hook("pre_llm_call", on_pre_llm_call)
    ctx.register_hook("post_api_request", on_post_api_request)
    ctx.register_hook("on_session_delete", on_session_delete)
    ctx.register_middleware("llm_request", on_llm_request)
    ctx.register_command("jev-routing", _command, description="Status, why, route, revert, budget, or suggest")
    ctx.register_tool(
        name="jev_route",
        toolset="hermes-jev-routing",
        schema={
            "name": "jev_route",
            "description": "Ask which model tier a request deserves. Does not switch the session.",
            "parameters": {
                "type": "object",
                "properties": {"text": {"type": "string", "description": "The request to classify."}},
                "required": ["text"],
            },
        },
        handler=lambda args, **kwargs: _dry_route(str((args or {}).get("text") or "")),
        description="Classify a request without switching.",
    )
    return None

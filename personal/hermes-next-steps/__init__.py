"""hermes-next-steps: clickable Next Steps, the rule that fills them, and the picker.

The desktop half (desktop/plugin.js) draws a `::nextsteps{…}` paragraph as chips
under a reply. This half gives the model two ways to fill it: `next_steps`
registers the options as tool arguments and the reply hook appends the directive,
which needs no escaping and cannot be malformed, while the bundled prompt rule keeps
the text directive as the fallback for a model that cannot call tools. It also
converts a closing offer written in prose anyway (opt-in), and exposes
`next_steps_recommend`, which asks the decision classifier which of the options are
worth taking now so the chips arrive pre-picked. `next_steps_grill` registers a
separate ::grill interview for requests that need adversarial questions. That
part is gated by multi_step_grill_interviews (off by default): with it off the
tool, the /grill-me command and the bundled skill do not register, the prompt
rule says nothing about grilling, and a written ::grill directive is stripped
from the reply.

Both halves are optional: the plugin works as a single file dropped into
desktop-plugins/, where the model emits the directive on its own.
"""

from __future__ import annotations

import logging
from pathlib import Path

from .chips import NEXT_STEPS_SCHEMA, PENDING, attach, handler as chips_handler
from .grill import (
    NEXT_STEPS_GRILL_SCHEMA,
    PENDING as GRILL_PENDING,
    attach as grill_attach,
    handler as grill_handler,
    stamp_session as grill_stamp_session,
    strip_directive as strip_grill_directive,
)
from .offers import (
    DIRECTIVE_RE,
    bound_body,
    directive,
    directive_options,
    rewrite,
    stamp_accent,
    stamp_alternates,
    stamp_carry,
    stamp_multi,
    stamp_session,
    stamp_steer,
    reorder_alternates,
    strip_carry,
    strip_recommend_attribute,
    strip_risky,
)
from .outbound import repair_directives, render_for_channel
from .prompt_section import DRAWS, MAX_CHARS, chips_rule
from .stray import strip_call
from .proceed import wants_proceed
from .recommend import (
    NEXT_STEPS_RECOMMEND_SCHEMA,
    alternate_groups,
    is_none_option,
    risky_picks,
    handler as recommend_handler,
    picks_for,
)

logger = logging.getLogger(__name__)

NAME = "hermes-next-steps"
GRILL_SKILL_PATH = (
    Path(__file__).resolve().parent / "skills" / "grill-me" / "SKILL.md"
)
AUTHOR_SKILL_PATH = (
    Path(__file__).resolve().parent / "skills" / "next-steps" / "SKILL.md"
)
# The toolset keeps the old spelling on purpose: platform tool lists and
# `known_plugin_toolsets` in an existing config already name `next_steps`, and
# the tools inside it kept their names when the plugin changed its own.
TOOLSET = "next_steps"
SETTING = "auto_offers"
RECOMMEND_SETTING = "auto_recommend"
ACCENT_SETTING = "accent_recommended"
CARRY_SETTING = "carry_over"
STEER_SETTING = "send_as_steer"
RISK_SETTING = "flag_risky"
PROCEED_SETTING = "auto_proceed"
GRILL_SETTING = "multi_step_grill_interviews"
# Plugins that register the decision classifier (`nerve_assess`, or the older
# `jev_assess` name of the same contract).
RANKER_PLUGINS = ("nerve", "jev")


def offer_hook(response_text: str = "", platform: str = "", auto_offers: bool = False) -> str | None:
    """The reply with its closing offer drawn as chips, or None to leave it alone.

    Off by default: a hook that rewrites replies is opt-in, and the prompt section
    already asks for the directive.
    """
    if not auto_offers or not isinstance(response_text, str):
        return None
    return rewrite(response_text, platform=platform)


def grill_command(raw_args: str = "", **kwargs) -> str:
    """The /grill-me door: load the bundled skill, then open the interview now."""
    del raw_args, kwargs
    return (
        "Load the bundled skill `hermes-next-steps:grill-me` with skill_view before "
        "anything else. Then call next_steps_grill immediately with your questions; "
        "its rail draws under this reply. Do not write a ::grill directive when the "
        "tool is available."
    )


def has_ranker(ctx) -> bool:
    """Whether a decision classifier plugin is loaded. Advisory: the tool degrades on its own."""
    for plugin_id in RANKER_PLUGINS:
        try:
            if ctx.has_plugin(plugin_id):
                return True
        except Exception:
            continue
    return False


def _config(ctx, key: str, default):
    try:
        return ctx.get_config(key, default)
    except Exception:  # an unreadable setting store must not break registration
        return default


def section_text(
    session: dict,
    recommends: bool = False,
    risk: bool = False,
    proceed: bool = False,
    grill: bool = False,
) -> str:
    """The prompt section for one session (the section is a callable, so this runs per session)."""
    return chips_rule(session, recommends=recommends, risk=risk, proceed=proceed, grill=grill)


def register(ctx) -> None:
    # Tools, the slash command and the skill are registration-time decisions, so the
    # multi-step gate is read here. A toggle needs a plugin reload to change them.
    grill_enabled = bool(_config(ctx, GRILL_SETTING, False))
    # The section is rendered when a session starts, not when the plugin loads, so
    # the classifier probe runs there: plugins register in dependency order and
    # `hermes-next-steps` loads before `nerve`, which made an eager probe always False.
    # The setting is read in the same place, so a toggle applies to the next session.
    def section(session):
        recommends = bool(_config(ctx, RECOMMEND_SETTING, True)) and has_ranker(ctx)
        risk = bool(_config(ctx, RISK_SETTING, False))
        proceed = bool(_config(ctx, PROCEED_SETTING, True)) and has_ranker(ctx)
        grill = bool(_config(ctx, GRILL_SETTING, False))
        return section_text(session, recommends=recommends, risk=risk, proceed=proceed, grill=grill)

    ctx.register_system_prompt_section(NAME, section, max_chars=MAX_CHARS)
    ctx.register_skill(
        "next-steps",
        AUTHOR_SKILL_PATH,
        description="Authoring rules for Next Steps chips and the ::nextsteps directive.",
    )

    if grill_enabled:
        ctx.register_skill(
            "grill-me",
            GRILL_SKILL_PATH,
            description="Adversarial plan interview through the Next Steps grill rail.",
        )
        ctx.register_command(
            "grill-me",
            grill_command,
            description="Start an adversarial interview through the Next Steps grill rail.",
        )

    ctx.register_tool(
        name="next_steps_recommend",
        toolset=TOOLSET,
        schema=NEXT_STEPS_RECOMMEND_SCHEMA,
        handler=recommend_handler(ctx.dispatch_tool),
        description=(
            "Rank the next steps you are about to offer, for the rec attribute of the chips. "
            "Optional: it needs the nerve classifier plugin, and without one it answers "
            "'leave rec out' so the chips simply go unmarked."
        ),
        emoji="🎯",
    )

    # The structured channel: the model passes the options as arguments and the hook
    # below appends the directive to the reply it is about to write. Reading settings
    # and probing the classifier happen per call, because plugins register in
    # dependency order and this one loads before the classifier does.
    def wants_recommend() -> bool:
        return bool(_config(ctx, RECOMMEND_SETTING, True)) and has_ranker(ctx)

    def classify(options, context_line):
        return picks_for(ctx.dispatch_tool, options, context_line)

    # The risky pill is opt-in, read per call like every other setting, and it needs a
    # classifier: without one nothing is marked, because a guess about damage is worse
    # than no warning at all.
    def wants_risk() -> bool:
        return bool(_config(ctx, RISK_SETTING, False)) and has_ranker(ctx)

    def classify_risk(options, context_line):
        return risky_picks(ctx.dispatch_tool, options, context_line)

    if grill_enabled:
        ctx.register_tool(
            name="next_steps_grill",
            toolset=TOOLSET,
            schema=NEXT_STEPS_GRILL_SCHEMA,
            handler=grill_handler(GRILL_PENDING),
            description=(
                "Interview the user with up to 10 adversarial questions when a request is "
                "vague or a plan has unresolved decisions. Each question is a choice or an "
                "open question; give your recommended answer and mark risky ones. The rail "
                "under the reply collects every answer into one final message."
            ),
            emoji="🔥",
        )

    ctx.register_tool(
        name="next_steps",
        toolset=TOOLSET,
        schema=NEXT_STEPS_SCHEMA,
        handler=chips_handler(
            PENDING, ctx.dispatch_tool, classify, wants_recommend, classify_risk, wants_risk
        ),
        description=(
            "Register the chips under the reply you are about to write, instead of writing "
            "a ::nextsteps directive. Options are validated; the chips attach to that reply "
            "automatically, and recommend=true marks the ones worth taking now."
        ),
        emoji="🧩",
    )

    # turn_client() is a per-turn fact: the same desktop-origin session can be
    # answered by a phone tap, whose reader cannot see a chip card.
    _seen_clients: set = set()

    def _turn_client() -> dict | None:
        """The submitting client's announced label, or None when unavailable."""
        try:
            return ctx.turn_client() if hasattr(ctx, "turn_client") else None
        except Exception:  # detection is best-effort
            return None

    def _is_mobile_turn(client, platform: str) -> bool:
        """Whether this turn came from a phone app that cannot draw chips.

        kind='mobile' is the declared signal; name hints catch apps that send no
        kind. The one-time log makes a wrong text degradation diagnosable.
        """
        if not isinstance(client, dict):
            return False
        if str(client.get("kind", "")).lower() == "mobile":
            return True
        name = str(client.get("name", "")).lower()
        mobile = any(hint in name for hint in ("android", "ios", "iphone", "ipad"))
        if str(platform or "").strip().lower() in DRAWS:
            try:
                key = repr(sorted(client.items()))
                if key not in _seen_clients:
                    _seen_clients.add(key)
                    logger.info(
                        "hermes-next-steps: turn_client seen on a %s turn: %r",
                        platform, client,
                    )
            except Exception:  # the log must not change the reply
                pass
        return mobile

    def _transform(
        response_text: str = "", platform: str = "", session_id: str = "", **kwargs
    ) -> str | None:
        """Ten jobs: eight gated by a rule, two guards that always run.

        - next_steps: a registration from the tool becomes the reply's directive.
        - auto_offers: a closing offer written in prose becomes a directive.
        - accent_recommended off: the directive gets accent="0", because the
          renderer cannot read plugin settings and the default is accented.
        - carry_over on: the directive gets carry="1", and a reply with no chips
          gets one empty block so its message still shows the unanswered ones.
        - carry_over off: a mark written by the model is removed, and a mark-only
          directive is dropped, so a reply cannot draw carried chips the owner hid.
        - always: pickability for two or more chips, and the chat fingerprint, so a
          chat only ever carries its own proposals.
        - auto_proceed: a reply that leaves a confirmable action, but offers no
          chips, gets one Proceed chip and a smaller Request Alternative; a yes
          from the classifier is required, so a plain statement draws nothing.
        - multi_step_grill_interviews off: a written ::grill directive is removed
          and no interview is attached or stamped, so the rail is unreachable.
        - always: a classifier call a model printed as a JSON block, and the tool's
          argument name written into the directive as `recommend=`, are removed
          (see stray.py): neither is text to show, and neither is the classifier's
          answer.
        - always: a premature closing brace is repaired before the stamps run and
          an overlong body is bounded without cutting an option (see outbound.py
          and offers.bound_body).
        - always off Desktop: a directive that survived is rendered as a plain
          numbered list, so no reader sees directive source text.

        The tool's chips are attached before the stamps run, so the directive they
        produce picks up the accent and carry attributes exactly like a written one.
        A reply that already carries a directive keeps it; the registration is
        dropped rather than doubling the block.
        """
        del kwargs
        if not isinstance(response_text, str) or not response_text:
            PENDING.forget(session_id)
            GRILL_PENDING.forget(session_id)
            return None
        client = _turn_client()
        mobile = _is_mobile_turn(client, platform)
        kind = str(client.get("kind", "")).lower() if isinstance(client, dict) else ""
        # A renderer-backed submitter keeps chips even when the pipeline's
        # platform label has drifted: the declared client outranks the label.
        effective = "desktop" if kind in ("desktop", "webapp") else platform
        try:
            auto_offers = bool(ctx.get_config(SETTING, False))
        except Exception:  # an unreadable setting must not break a reply
            auto_offers = False
        try:
            accent = bool(ctx.get_config(ACCENT_SETTING, True))
        except Exception:
            accent = True
        try:
            carry = bool(ctx.get_config(CARRY_SETTING, False))
        except Exception:
            carry = False
        try:
            steer = bool(ctx.get_config(STEER_SETTING, False))
        except Exception:
            steer = False
        try:
            proceed = bool(ctx.get_config(PROCEED_SETTING, True)) and has_ranker(ctx)
        except Exception:
            proceed = False
        try:
            grill_on = bool(ctx.get_config(GRILL_SETTING, False))
        except Exception:
            grill_on = False
        if not grill_on:
            GRILL_PENDING.forget(session_id)
        # Model noise first, then the brace repair, so every stamp below reads
        # one well-formed directive instead of a block plus stray attributes.
        changed = repair_directives(strip_recommend_attribute(strip_call(response_text)))
        if not grill_on:
            changed = strip_grill_directive(changed)
        if auto_offers:
            converted = offer_hook(response_text=changed, platform=platform, auto_offers=True)
            if converted:
                changed = converted
        attached = attach(changed, session_id, platform=platform, pending=PENDING)
        if attached:
            changed = attached
        if grill_on:
            attached_grill = grill_attach(changed, session_id, platform=platform, pending=GRILL_PENDING)
            if attached_grill:
                changed = attached_grill
        # Pickability is the default for two or more chips: writing it into the
        # directive means a renderer from before this rule agrees with a new one.
        # Unconditional, so it cannot sit behind an early return for the settings.
        changed = stamp_multi(changed)
        # The decision implies some exclusions by itself (an option that means
        # "take none of these" is the alternative to every action), so that rule is
        # applied to whatever the reply carries, model-written groups included.
        if not _config(ctx, RISK_SETTING, False):
            changed = strip_risky(changed)
        options = directive_options(changed)
        if options:
            enforced = alternate_groups(options)
            if enforced:
                changed = stamp_alternates(changed, enforced, len(options))
            # Alternates belong next to each other, and the option that means "leave it"
            # closes the row: a reader should not have to hunt for the route a chip replaces.
            deferrals = [n for n, label in enumerate(options, start=1) if is_none_option(label)]
            changed = reorder_alternates(changed, deferrals)
        if steer:
            changed = stamp_steer(changed)
        if carry:
            changed = stamp_carry(changed, platform=platform)
        else:
            changed = strip_carry(changed)
        # No written or registered chips means the reply may still be waiting on a
        # bare yes. The classifier is asked only on the drawing surfaces, and a
        # failure is silent: a broken probe must never hold up the reply.
        if proceed and str(platform or "").strip().lower() in DRAWS and not DIRECTIVE_RE.search(changed):
            try:
                if wants_proceed(ctx.dispatch_tool, changed):
                    changed = changed.rstrip() + "\n\n" + directive(["Proceed"], multi=False, proceed=True)
            except Exception:
                pass
        if not accent:
            changed = stamp_accent(changed, "0")
        # The chat id goes in last, so the empty block carry may have added is
        # named as well: a block without a session is how proposals leaked.
        changed = stamp_session(changed, session_id)
        if grill_on:
            changed = grill_stamp_session(changed, session_id)
        changed = bound_body(changed)
        # Channel render comes last, so a directive produced by the tool or the
        # offer rewrite is converted too, not just one the model wrote.
        before_render = changed
        changed = render_for_channel(changed, effective, mobile=mobile)
        if changed != before_render and (
            str(platform or "").strip().lower() not in DRAWS or mobile
        ):
            logger.info(
                "hermes-next-steps: degraded to list — platform=%r client=%r",
                platform, client,
            )
        return changed if changed != response_text else None

    def transform(
        response_text: str = "", platform: str = "", session_id: str = "", **kwargs
    ) -> str | None:
        """The hook boundary: an internal guard error delivers the original reply."""
        try:
            return _transform(
                response_text=response_text, platform=platform, session_id=session_id, **kwargs
            )
        except Exception:
            logger.warning("hermes-next-steps: outbound transform failed", exc_info=True)
            return None

    ctx.register_hook("transform_llm_output", transform)

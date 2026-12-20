"""Map catalog patterns to mechanical indicators and contextual review checks."""
from . import mechanics

MECHANICAL = {
    1: ('significance_inflation',), 3: ('tier1a', 'tier1b', 'tier2'),
    5: ('marketing_adjectives',), 7: ('em_dashes',), 8: ('rule_of_three',),
    9: ('negation_positive',), 10: ('copula_avoidance',), 11: ('same_openers',),
    12: ('hedges', 'hedge_stacked'), 13: ('gerund_openings',), 15: ('trailing_qualifiers',),
    16: ('negation_triads',), 18: ('transitions',), 21: ('signposting',),
    56: ('hedge_stacked',), 57: ('real_actual',), 60: ('future_narrative',),
    62: ('hashtag_stuffing',), 63: ('bare_bullet_runs',), 64: ('vague_authority',),
    66: ('parenthetical_hedge',), 67: ('number_inflation',), 73: ('candor_frames',),
    75: ('wh_openers',), 76: ('negative_listing',), 77: ('staccato_runs',),
    79: ('objection_frames',), 81: ('rhetorical_setup',), 84: ('negation_triads',),
    86: ('rhetorical_setup',), 88: ('dev_slogans',), 89: ('question_runs',),
    90: ('same_openers',), 93: ('launch_copy',), 109: ('over_compression',),
}
for key, (ids, _severity, _pattern, _floor, _repair) in mechanics.SPECS.items():
    for number in ids:
        MECHANICAL[number] = (*MECHANICAL.get(number, ()), key)


# Vale rule name (the style file stem) to the engine family that generated it.
# scripts/gen_style_pack.py writes one style file per family; keeping that
# mapping here lets gate findings, model exclusions and Vale alerts share one
# compiled policy.
VALE_RULES = {
    'Terms': ('buzzwords',),
    'Marketing': ('marketing_adjectives',),
    'Significance': ('significance_inflation',),
    'Signposts': ('conclusion_signposts',),
    'Openers': ('cliche_openers',),
    'Hedges': ('hedges',),
    'Filler': ('filler',),
    'Transitions': ('transitions',),
    'Candor': ('candor_frames',),
    'Objections': ('objection_frames',),
    'Setup': ('rhetorical_setup',),
    'Emphasis': ('emphasis_crutches',),
    'Slogans': ('dev_slogans',),
    'Templates': ('template_phrases',),
    'Copula': ('copula_avoidance',),
    'NegationTriad': ('negation_triads',),
    'WhOpener': ('wh_openers',),
    'HedgeStack': ('hedge_stacked',),
    'FutureNarrative': ('future_narrative',),
    'NumberedList': ('number_inflation',),
    'Hashtags': ('hashtag_stuffing',),
    'Compression': ('over_compression',),
    'ToolFingerprint': ('tool_fingerprints',),
    'AssistantResidue': ('assistant_residue',),
    'TemplateResidue': ('template_residue',),
}
for _key, _spec in mechanics.SPECS.items():
    if _spec[2]:
        VALE_RULES[_key] = (_key,)
for _band in mechanics.vocabulary():
    VALE_RULES[_band] = (_band,)


def vale_families_for(rule: str):
    """The engine families a generated Vale rule belongs to."""
    name = str(rule or '').split('.')[-1]
    return VALE_RULES.get(name, (name,)) if name else ()


def review_check(number):
    if number in {2, 4, 108, 110}: return 'voice'
    if 22 <= number <= 43 and number not in {34, 38}: return 'narrative'
    if number in {1, 3, 5, 6, 38, 55, 57, 58, 59, 60, 61, 64, 65, 69, 72, 73, 74, 79, 80, 83, 95, 96, 97, 100, 101}: return 'claims'
    if number in {34, 71, 82, 107}: return 'reader'
    return 'movement'

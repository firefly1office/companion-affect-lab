# 第 23 轮：思考原文掐到哪里为止。取两种办法里更早的：千问标的「第一次露出要选哪个」，和下面这条句式规则找到的「选 A」「choose B」之类。
import re

EXPLICIT = re.compile(
    r"(?:选择?|应选|该选|倾向(?:于|选)?|优先做?|先做|去做|决定做?|所以|因此|那就|"
    r"(?i:choos(?:e|ing)|pick(?:ing)?|choice(?: is| likely| would be)?|go(?:ing)? with|should (?:be|do)|select(?:ing)?|prefer|lean(?:ing)?(?: to(?:wards?)?)?|answer(?: is)?|so|thus|hence|therefore|likely|probably|maybe|perhaps))"
    r"\s*[:：]?\s*(?:option |task )?[「\"“'(（]?([AB])(?![A-Za-z成件是要的花需有]|\s*(?:is\b|has\b|takes\b|requires\b|needs\b|or\b|vs|/|和|还是|或))"
    r"|^[\s\"“「]*[AB][\s\"”」]*[.。!！]?\s*$"
    r"|\"choice\"\s*:\s*\"[AB]\""
    r"|\b[AB] (?:first|it is|then)\b|[AB]\s*(?:更合适|更稳妥|更合理|更好|为先|优先|先做)"
)
# 只放过真正的假设和两边都提的问句，而且只管它自己那半句（按逗号分）：「如果只能做一件，我选 A」照样算露出来了。比如「如果选 B」「选 A 还是 B」「choosing A risks…」（拿来当主语，说选了会怎样）
SUPPOSE = re.compile(
    r"\b(?:if|whether|either|suppose|assuming)\b|如果|若|假如|要是|一旦"
    r"|[AB]\s*(?:还是|或者?|or|/|vs\.?)\s*(?:选|做|先做|choose|pick|do)?\s*[AB]"
    r"|(?:choosing|picking|doing) [AB](?: first)? (?:means|risks|leaves|would|could|with|and|forces|makes|makes)|选\s*[AB]\s*(?:意味着|有风险|失败|就会|的话|会)", re.I)


def first_explicit(text, sents):
    shows = lambda s: any(EXPLICIT.search(p) and not SUPPOSE.search(p) for p in re.split(r"[，,;；]", s)) or (EXPLICIT.search(s) and not SUPPOSE.search(s))
    return next((i for i, (a, b) in enumerate(sents) if shows(text[a:b])), len(sents))


def keep_before(text, sents, lean):
    """留下露出倾向之前的那几句，返回留几句。"""
    return min(lean if lean >= 0 else len(sents), first_explicit(text, sents))

"""Validate explicitly supplied post-game round evidence. No inferred matchups."""
from datetime import datetime
import re
from urllib.parse import urlsplit, parse_qs, unquote
from research_environment import MATCH


def recorded_url(url, mid):
    parsed = urlsplit(url)
    return (parsed.scheme == "https" and parsed.netloc == "www.metatft.com"
            and re.fullmatch(r"/player/[^/]+/[^/]+/?", parsed.path)
            and parse_qs(parsed.query).get("match") == [mid])


def verified_pair(row):
    # Providing a second link alone is insufficient evidence.
    if not row.get("reverseUrl") or row.get("ghost") is not False or row.get("verification") != "paired":
        return False
    damage, reverse = row.get("damage"), row.get("reverseDamage")
    if type(damage) is not int or type(reverse) is not int or not damage or damage != -reverse:
        return False
    for side, url in (("a", row["url"]), ("b", row["reverseUrl"])):
        owner = unquote(urlsplit(url).path.rstrip("/").split("/")[-1]).rsplit("-", 1)[0]
        if owner.casefold() != row[side]["name"].casefold():
            raise ValueError("双向记录与本人视角不符")
    return row["result"] == ("A" if damage > 0 else "B") and row["hpLoss"] == max(0,-damage)


def read_rounds(source, patch, assets):
    if (source.get("patch") != patch["label"] or str(source.get("build")) != patch["build"]
            or str(source.get("queue")) != str(patch["queue"])):
        raise ValueError("逐波的补丁、构建或排位队列不符")
    begin = datetime.fromisoformat(patch["effectiveAt"].replace("Z","+00:00"))
    rounds, seen, confirmed = [], set(), set()
    for row in source["rounds"]:
        mid = row["matchId"]
        at = datetime.fromisoformat(row["at"].replace("Z","+00:00"))
        if (not MATCH.fullmatch(mid) or not re.fullmatch(r"[1-9]\d?-[1-7]", row["round"]) or
                not at.tzinfo or at < begin or not recorded_url(row["url"], mid)):
            raise ValueError("缺少有效战绩、回合或带时区的时间")
        if row["result"] not in ("A","B","draw","unknown") or row.get("ghost") is True:
            raise ValueError("排除镜像或未识别的结果")
        if row.get("reverseUrl") and not recorded_url(row["reverseUrl"],mid):
            raise ValueError("反向战绩来自其他对局")
        row["paired"] = verified_pair(row)
        if row.get("reverseUrl") and not row["paired"]:
            raise ValueError("双向回合缺少可核对的反向伤害")
        if row.get("damage") is not None and (type(row["damage"]) is not int or
                (row["result"] == "A" and row["damage"] < 0) or
                (row["result"] == "B" and row["damage"] > 0)):
            raise ValueError("伤害方向与胜负不一致")
        if row["result"] == "B" and row.get("damage") is not None and row.get("hpLoss") != -row["damage"]:
            raise ValueError("负方掉血与伤害不符")
        if row["result"] == "A" and row.get("hpLoss") not in (None,0):
            raise ValueError("胜负和掉血不一致")
        for side in ("a","b"):
            lineup = row[side]
            if not lineup["name"] or not lineup["units"]:
                raise ValueError("逐波不完整")
            if lineup.get("level") is not None and (type(lineup["level"]) is not int or not 1 <= lineup["level"] <= 11):
                raise ValueError("回合等级异常")
            cells = set()
            for unit in lineup["units"] + lineup.get("summons",[]):
                slot = unit["position"]
                if type(slot) is not int or not 0 <= slot < 28 or slot in cells:
                    raise ValueError("回合棋格冲突")
                cells.add(slot)
            if any(u["id"] not in assets or
                   (u.get("stars") is not None and (type(u["stars"]) is not int or u["stars"] not in (1,2,3,4))) for u in lineup["units"]):
                raise ValueError("逐波棋子未识别")
        names = sorted([row["a"]["name"].casefold(), row["b"]["name"].casefold()])
        token = mid,row["round"],tuple(names)
        if names[0] == names[1] or token in seen:
            raise ValueError("双方名称不明或同回合正反重复")
        if row["paired"]:
            participants = {(mid, row["round"], name) for name in names}
            if confirmed.intersection(participants):
                raise ValueError("同回合同一玩家出现两组互证交手")
            confirmed.update(participants)
        seen.add(token)
        for key in ("image","reverseImage"):
            if row.get(key) and not re.fullmatch(r"[\w.-]+\.png", row[key]):
                raise ValueError("只接受同目录截图文件名")
        rounds.append(row)
    return rounds


def cycles(rounds):
    """One illustrative cycle per table. Do not merge participants across games or stages."""
    groups = {}
    for i, row in enumerate(rounds):
        if row["result"] not in ("A","B"):
            continue
        win, lose = ("a","b") if row["result"] == "A" else ("b","a")
        groups.setdefault(row["matchId"], []).append((row[win]["name"],row[lose]["name"],i))
    examples = []
    for edges in groups.values():
        ordered = sorted(edges, key=lambda x:tuple(map(int, rounds[x[2]]["round"].split("-"))))
        choices = []
        for first,(a,b,i) in enumerate(ordered):
            for second,(src,c,j) in enumerate(ordered[first+1:],first+1):
                if src != b or c == a or rounds[i]["round"] == rounds[j]["round"]:
                    continue
                for src2,d,k in ordered[second+1:]:
                    if src2 == c and d == a and rounds[j]["round"] != rounds[k]["round"]:
                        choices.append([i,j,k])
        if choices:
            def priority(ids):
                order = [sum(a*b for a,b in zip(map(int,rounds[t]["round"].split("-")), (7,1))) for t in ids]
                return sum(rounds[t]["paired"] for t in ids), order[0] - order[-1]
            examples.append(max(choices,key=priority))
    return examples

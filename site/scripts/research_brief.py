"""Build a local, self-contained editorial briefing from verified public snapshots."""
import argparse
import base64
from datetime import datetime, timezone, timedelta
import json
import mimetypes
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlsplit, quote, parse_qsl, urlencode

from research_environment import compare_tables
from research_lineups import review_controls
from research_lineups_source import TIERS, MIN_GAMES, validate_counts, measure

SCRIPTS = Path(__file__).resolve().parent
SITE = SCRIPTS.parent
TEMPLATES = SCRIPTS / "research"
BEIJING = timezone(timedelta(hours=8))


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def time_of(stamp):
    moment = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if moment.tzinfo is None:
        raise ValueError("研究批次缺时区")
    return moment.astimezone(BEIJING)


def local_only(path):
    path = path.resolve()
    if path.is_relative_to(SITE.parent):
        raise ValueError("研究成品和个人战绩只保存在公开仓库外")
    return path


def atomic(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, newline="\n", delete=False) as out:
        out.write(body)
    tmp = Path(out.name)
    try:
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def compact(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def subset(row, names):
    return {name:row[name] for name in names.split() if name in row}


def portraits(season):
    public = (SITE / "public").resolve()
    assets = {}
    for unit in season["units"]:
        item = subset(unit, "name cost")
        path = (public / unit["image"].lstrip("/")).resolve()
        if path.is_relative_to(public) and path.is_file() and path.suffix.lower() in (".jpg", ".png", ".webp"):
            item["icon"] = "data:" + mimetypes.guess_type(path)[0] + ";base64," + base64.b64encode(path.read_bytes()).decode()
        assets[unit["id"]] = item
    return assets


def check_window(scope, players, tables, studies):
    for source in (players, tables, studies):
        if source["patch"] != scope["label"] or str(source["build"]) != scope["build"]:
            raise ValueError("版本或构建号不同，保留原早报")
        if str(source.get("queue", source.get("scope", {}).get("queue"))) != str(scope["queue"]):
            raise ValueError("队列不一致")
        if time_of(source["asOf"]) < time_of(scope["effectiveAt"]):
            raise ValueError("样本早于版本")
    if tables["asOf"] != players["asOf"] or len(tables["tables"]) != players["coverage"]["tables"]:
        raise ValueError("整桌与玩家批次不一致，等待本批写完")
    if not studies.get("complete") or studies.get("errors"):
        raise ValueError("专项研究有未完成项，保留上次完整早报")
    if not players.get("players") or not tables.get("tables") or players["target"] != 28:
        raise ValueError("缺少近 28 场或完整桌")
    if players["coverage"].get("limited"):
        raise ValueError("公开源已限流，保留前一份早报")
    if tables.get("sampling", {}).get("selectedByPlacement") is not False:
        raise ValueError("同桌比较必须使用不按结算名次筛选的独立桌")
    if abs(time_of(studies["asOf"]) - time_of(players["asOf"])) > timedelta(days=1):
        raise ValueError("玩家与专项研究相隔超过一天，请重跑旧批次")


def combine_studies(patch, players, tables, reports):
    """Append independent cohorts. Never pool overlapping rows or replace a benchmark."""
    combined = dict(reports[0], results=[])
    roster_keys, ids = set(), set()
    for report in reports:
        check_window(patch, players, tables, report)
        if (report["scope"] != combined["scope"] or report["minGames"] != MIN_GAMES or
                report["catalogAt"] != players["catalogAt"]):
            raise ValueError("研究段位池、起报线或攻略底稿不一致")
        if time_of(report["asOf"]) > time_of(combined["asOf"]):
            combined["asOf"] = report["asOf"]
        for row in report["results"]:
            key = tuple(sorted(row["rosterIds"])), tuple(sorted(row["originalIds"]))
            if key in roster_keys or row["id"] in ids:
                raise ValueError("专项对照重复")
            if row["status"] != "complete" or [t["key"] for t in row["tiers"]] != [k for k, _ in TIERS]:
                raise ValueError("专项缺少完整段位对照")
            for i, tier in enumerate(row["tiers"]):
                selected = ",".join(sorted(k.upper() for k, _ in TIERS[i:]))
                if tier.get("scope") != dict(report["scope"],rank=selected):
                    raise ValueError("分段查询的实际窗口或段位错误")
                checks = [tier[k] for k in ("variant", "original", "system", "core")] + tier["coreBreakdown"]
                checks += [s[k] for s in tier["comparisons"] for k in ("original", "variant")]
                for stat in filter(None, checks):
                    validate_counts(stat["counts"], stat["games"])
                    measured = measure(stat["counts"], "", "", "")
                    if any(stat.get(k) != measured[k] for k in ("top4","mean","win")):
                        raise ValueError("名次分桶与摘要不符，小样本只计数")
            roster_keys.add(key)
            ids.add(row["id"])
            item = dict(row, batchAt=report["asOf"])
            item["verdict"], item["note"] = review_controls(row, row["verdict"], row["note"])
            combined["results"].append(item)
    return combined


def compress_players(source, gear_names):
    # Store one copy of each item name. Board order aligns with the equipment and stars.
    players = []
    for p in source:
        item = subset(p, "name tier region url games complete top4 mean first")
        item["matches"] = [[m["matchId"], m["at"], m["placement"], m["level"], m["tier"],
                            [u["id"] for u in m["units"]], m.get("buildSource"),
                            [[u["stars"], *[gear_names.setdefault(i,len(gear_names)) for i in u["items"]]]
                             for u in m["units"]], m.get("duration")] for m in p["matches"]]
        item["specialties"] = [subset(k,"id coreIds games placements") for k in p.get("specialties", [])]
        players.append(item)
    return players


def compress_leads(source):
    rows = []
    for item in source:
        lead = subset(item, "id name kind verdict coreIds rosterIds roster core level change guide guideUrl "
                            "original out into firstSeen firstDetected shortlistedAt earliestExact latestSeen playerCount repeatPlayers lobbies "
                            "games mean top4 first exact exactPlayers exactLobbies signalPlayers inFrequencyGroups seedIds "
                            "afterDetection independent mentioned guideChecked exactExamples exactRepeatPlayers exactFirstSeen exactLatestSeen route exactEvidence")
        lead["players"] = []
        lead["repeatPlayers"] = sum(p["games"] >= 2 for p in item["players"])
        for p in item["players"]:
            person = subset(p, "name tier region url total complete games firstSeen firstMatchId placements context repeat")
            person["ids"] = [m["matchId"] for m in p["matches"]]
            if len(lead["players"]) >= 6:
                person.pop("context", None)
            if person.get("context"):
                for group in ("near", "wide"):
                    if group in person["context"] and person["context"][group]:
                        person["context"][group] = subset(person["context"][group], "games placements matches")
            lead["players"].append(person)
        rows.append(lead)
    return rows


def label(item):
    if item.get("guide") and item.get("into"):
        return item["guide"] + " · " + str(item["level"]) + "级换" + "、".join(item["into"])
    return item["name"]


def collect_inputs(args, root):
    players, studies = root / "players", root / "studies"
    subprocess.run([sys.executable, "-B", "-X", "utf8", str(SCRIPTS / "research_players.py"),
                    "--out",str(players),"--tables",str(args.tables),"--" + args.collect], cwd=SITE, check=True)
    source = read(players / "report.json")
    if source["coverage"].get("limited"):
        raise ValueError("公开源已限流，不继续查询")
    if not args.input and not args.priority and not any(
            entry["kind"] in ("new", "variant") for entry in source["results"]):
        from guide_stats_window import current_cohort
        info = subset(source, "patch build asOf catalogAt")
        info.update(scope=current_cohort(SITE / "data").window, results=[], complete=True,
                    errors=[], minGames=MIN_GAMES)
        atomic(studies / "report.json", compact(info))
        return
    command = [sys.executable, "-B", "-X", "utf8", str(SCRIPTS / "research_lineups.py"),
               "--players", str(players / "report.json"), "--limit", str(args.limit),
               "--output", str(studies / "report.json"), "--export-input", str(studies / "selection.json")]
    if args.input:
        command.extend(["--input", str(args.input.resolve())])
    for item in args.priority:
        command.extend(["--priority", item])
    subprocess.run(command, cwd=SITE, check=True)


def read_history():
    result = subprocess.run(["node", "--experimental-strip-types", str(SCRIPTS / "research_history.mjs")],
                            cwd=SITE, stdout=subprocess.PIPE, check=True)
    return json.loads(result.stdout)


def add_board_changes(rows):
    swaps = [r for r in rows if r.get("out") and r.get("original") and r.get("rosterIds")]
    if not swaps:
        return
    pairs = [[r.get("originalIds") or r["original"], r["rosterIds"]] for r in swaps]
    result = subprocess.run(["node", "--experimental-strip-types", str(SCRIPTS / "research_board.mjs")],
                            input=compact(pairs).encode("utf-8"), cwd=SITE, stdout=subprocess.PIPE, check=True)
    for row, text in zip(swaps, json.loads(result.stdout), strict=True):
        row["naturalChanges"] = text


def safe_markdown(text):
    return "".join(c for c in str(text) if c not in "[]()<>*|\n\r\\`")


def proof(title, url):
    parsed = urlsplit(url or "")
    if parsed.scheme != "https" or parsed.netloc not in ("www.metatft.com", "tftnotes.com", "matches3.metatft.com"):
        return safe_markdown(title)
    if parsed.netloc == "tftnotes.com":
        params = dict(parse_qsl(parsed.query), rum_ignore="1")
        url = parsed._replace(query=urlencode(params)).geturl()
    return "[" + safe_markdown(title) + "](" + url.replace(")", "%29").replace("(", "%28").replace("\n","") + ")"

def describe(stat):
    if not stat:
        return "缺数据"
    return f"{stat['games']:,} 席" + (f" · 均名 {stat['mean']:.2f}" if stat.get("mean") is not None else "")


def topic_link(sid, text="复核这套"):
    return f"[{safe_markdown(text)}](index.html#today/{quote(sid, safe='')})"


def exemplar(row, lead):
    if row.get("examples"):
        e = row["examples"][0]
        return proof(e["name"] + " 第" + str(e["placement"]) + "名", e["url"])
    return first_game(lead["exactExamples"], "完整盘") if lead else ""


def first_game(players, text):
    if not players:
        return ""
    p = min(players, key=lambda v: time_of(v["firstSeen"]))
    url = p["url"].split("?")[0] + "?match=" + p["firstMatchId"]
    return proof(f"{text} · {p['name']} {time_of(p['firstSeen']):%m/%d %H:%M}", url)


def revisit_summary(follow, leads):
    by_id = {lead["id"]:lead for lead in leads}
    lines = [f"## 发现后复查 · {time_of(follow['asOf']):%m/%d %H:%M}", "",
             f"沿用原批可读玩家 {follow['public']}/{follow['requested']} 人。"
             f"有 {follow['active']} 人新增可核战绩，共 {follow['games']} 席、{follow['tables']} 桌。"
             f"另有 {follow['unverified']} 席未核实，已排除。首见限于本批玩家的原窗口，复查结果不计入原样本。", ""]
    start = len(lines)
    for row in follow["results"]:
        lead = by_id[row["id"]]
        if lead["kind"] == "known" or not row["evidence"]:
            continue
        sample = max(row["evidence"], key=lambda r:(r["exact"],r["route"],r["at"]))
        label_for_match = sample["name"] + " 第" + str(sample["place"]) + "名"
        lines.append(f"- {safe_markdown(label(lead))} · 同打法 {row['route']} 席，"
                     f"原玩家 {row['known']} 人，本次首见 {row['first']} 人。"
                     f"完整盘 {row['exact']} 席。{proof(label_for_match, sample['url'])}")
    if len(lines) == start:
        lines.append("原批库外候选和换卡样板未见同打法或同级完整盘。")
    return lines + [""]


def trace_summary(trace, leads):
    by_id = {lead["id"]:lead for lead in leads}
    lines = [f"## 原样本外的复玩者 · {time_of(trace['asOf']):%m/%d %H:%M}", "",
             f"排除原批 {trace['excluded']} 人。按同打法找复玩，玩家按当局段位核实。"
             "下列战绩可能早于发现时间，未并入原样本。", ""]
    ranks = {"MASTER":"大师", "GRANDMASTER":"宗师", "CHALLENGER":"王者"}
    if trace.get("rankedAt"):
        lines.extend([f"同打法分级截至 {time_of(trace['rankedAt']):%m/%d %H:%M}。无重复弈子，其余补位与装备不限。", ""])
    if trace.get("unpinned"):
        missing = "、".join(safe_markdown(by_id[k]["name"]) for k in trace["unpinned"])
        lines += [f"{missing} 尚无稳定羁绊档位，未反查。", ""]
    for row in trace["results"]:
        people = [p for p in row["players"] if p["hits"]>=2]
        independent = [p for p in people if p["separate"]>=2]
        route = by_id[row["id"]]["route"]
        name = "、".join(route["seed"]) + " · " + " · ".join(route["traits"])
        url = "index.html#today/" + quote(row["id"], safe="") + "/trace"
        lines.append(f"- **[{safe_markdown(name)}]({url})** 另有 {len(people)} 人复玩，"
                     f"剔除与原玩家同桌的对局后仍有 {len(independent)} 人复玩。")
        if row.get("ranked"):
            group = row["ranked"]
            tier = group["tiers"][0]
            samples = [tier["total"], *(s for s in tier["parts"] if s["games"])]
            text = " · ".join(proof(s["label"] + " " + describe(s),s["url"]) for s in samples)
            lines.append(f"  - 钻石以上同打法 · 结算等级 {time_of(tier['total']['asOf']):%m/%d %H:%M}　{text}")
            if not tier["aligned"]:
                lines.append("  - 各等级合计与总体不同步，单独看各组。")
            if tier["stars"]:
                unit = route["seed"][route["seedIds"].index(group["probe"])]
                text = " · ".join(proof(s["label"] + " " + describe(s),s["url"]) for s in tier["stars"])
                lines.append(f"  - {group['level']} 级{safe_markdown(unit)}　{text}")
        groups = {}
        for player in row["players"]:
            for e in player["evidence"]:
                groups.setdefault((e["level"],e["size"],e["shape"]), []).append(e["place"])
        if groups:
            counts = [f"{level} 级{kind} {len(pos)} 场 {sum(n<=4 for n in pos)} 次前四"
                      for (level,_,kind),pos in sorted(groups.items())]
            lines.append("  - 所有核实玩家（含单局）　" + "，".join(counts) + "。")
        for p in people[:3]:
            evidence = " · ".join(proof(f"{ranks[g['tier']]}第{g['place']}名",g["url"]) for g in p["evidence"])
            lines.append(f"  - {safe_markdown(p['name'])}（{p['region']}）近 {p['games']} 局符合段位的战绩中，"
                         f"同打法 {p['hits']} 局，前四 {p['top']} 次，登顶 {p['wins']} 次。{evidence}")
    return lines + [""]


def summary(data):
    cover, studies = data["coverage"], data["studies"]
    lines = [f"# 云顶笔记 · 站主早报 {data['patch']}", "",
             f"玩家截点 {time_of(data['asOf']):%m/%d %H:%M}，专项查数截至 {time_of(data['studyAt']):%m/%d %H:%M}（北京时间）。"
             f"覆盖 {cover['players']} 位公开玩家，{cover['completePlayers']} 位满 28 场，{cover['lobbies']:,} 个不同对局。",
             "", "[打开选题](index.html) · [高分玩家](index.html#people) · [逐波交手](index.html#rounds) · [同桌环境](index.html#env) · [版本与回测](index.html#history) · [攻略复查](index.html#review)","",
             f"复核 {len(studies)} 张棋盘，检查 {len(data['history']['review'])} 套攻略。"
             f"同桌另取 {len(data['env']['tables']):,} 个完整对局。各口径有重叠。",
             f"可比的已收录盘中，{sum(bool(x.get('shortlistedAt')) for x in data['leaders'])} 张有收录前的选题记录，"
             f"{sum(not x.get('shortlistedAt') for x in data['leaders'])} 张只有事后查到的早期战绩。", ""]
    if data.get("suggestions"):
        lines.extend(["[查看建议稿与本机草稿](index.html#drafts)", ""])
    follow = data.get("follow")
    if follow:
        lines += revisit_summary(follow, data["leads"])
    if data.get("trace") and (data["trace"]["results"] or data["trace"]["unpinned"]):
        lines += trace_summary(data["trace"], data["leads"])
    lines += ["## 优先复核", ""]
    if not any(row["verdict"] in ("值得复核", "有转复核", "核对羁绊") for row in studies):
        lines += ["本批暂无优先变阵。", ""]
    def priority(row):
        if row["verdict"] != "值得复核":
            return 3 if row["verdict"] == "有转复核" else 4
        return 2 if any(x["key"] == "stars-0-2" and x["variant"]["games"] < MIN_GAMES
                        for x in row["tiers"][0]["comparisons"]) else 1
    for row in sorted(studies, key=priority):
        if row["verdict"] not in ("值得复核", "有转复核", "核对羁绊"):
            continue
        lead = next((l for l in data["leads"] if l["id"] in row["sourceIds"]), None)
        lines += ["### " + topic_link(row["id"], label(row)), ""]
        if row["out"]:
            lines.append("下" + "、".join(row["out"]) + "，上" + "、".join(row["into"]) + "。")
        if row.get("naturalChanges"):
            lines.append("天然羁绊 · " + row["naturalChanges"] + "。")
        lines.append(row["note"])
        if lead and lead.get("mentioned"):
            lines.append("攻略已提到" + "、".join(lead["mentioned"]) + "，先核对是否只需补盘。")
        lines.append("")
        control = None
        if row["verdict"] == "有转复核":
            primary = row["tiers"][0]
            control = next((item["key"] for item in primary["comparisons"] if item["key"].startswith("has")
                            and item["variant"]["games"] >= primary["variant"]["games"] * .9), None)
        if priority(row) == 2:
            control = "stars-3"
        for tier in row["tiers"][:2]:
            pair = next((item for item in tier["comparisons"] if item["key"] == control), None) if control else tier
            if pair and pair.get("variant") and pair.get("original"):
                restriction = " · " + pair["label"] if control else ""
                uncertain = pair.get("interval") and pair["interval"][0] <= 0 <= pair["interval"][1]
                lines.append("- " + tier["label"] + restriction + "，" +
                             proof("原盘 " + describe(pair["original"]), pair["original"]["url"]) + "，" +
                             proof("换后 " + describe(pair["variant"]), pair["variant"]["url"]) + "。" +
                             ("差距仍可能来自波动。" if uncertain else ""))
        for item in row["tiers"][0]["comparisons"]:
            if item["key"] in ("slot1", "slot2"):
                lines.append("- 钻石以上 · " + item["label"] + "，" +
                             proof("原盘 " + describe(item["original"]), item["original"]["url"]) + "，" +
                             proof("换后 " + describe(item["variant"]), item["variant"]["url"]) + "。")
        evidence = [proof("原攻略", row.get("guideUrl")), exemplar(row, lead)]
        lines.append("- " + " · ".join(filter(None, evidence)))
        lines.append("")
    extra = [s for s in studies if s["id"].startswith("follow.") and s["verdict"]=="继续观察"]
    if extra:
        lines += ["## 复查发现的其他补位", ""]
        for s in extra:
            change = "下" + "、".join(s["out"]) + "，上" + "、".join(s["into"]) + "。"
            if s.get("naturalChanges"):
                change += "天然羁绊 · " + s["naturalChanges"] + "。"
            lines += ["- " + topic_link(s["id"], label(s)) + "　" + change + exemplar(s,None) + "。" + s["note"]]
        lines.append("")
    lines += ["## 追踪高分玩家", ""]
    for lead in data["leads"]:
        if lead["kind"] != "new" or not lead["players"]:
            continue
        p = lead["players"][0]
        top4, wins = sum(n <= 4 for n in p["placements"]), p["placements"].count(1)
        profile = next(u for u in data["people"] if (u["name"],u["region"]) == (p["name"],p["region"]))
        last = max((m for m in profile["matches"] if m[0] in p["ids"]), key=lambda m:m[1], default=None)
        link = profile["url"] + ("?match=" + last[0] if last else "")
        study = next((s for s in studies if lead["id"] in s.get("sourceIds", [])), None)
        sid = study["id"] if study else "track." + lead["id"]
        def hits(entries):
            return sum(x["games"] for x in entries if (x["region"], x["name"]) == (p["region"], p["name"]))
        route, exact = lead["route"], lead["exactExamples"]
        lines += ["### " + topic_link(sid, lead["name"]), "",
                  f"{proof(p['name'], link)} 近 {p['total']} 局中 {p['games']} 局核心同场，其中 {top4} 局前四、{wins} 局登顶。"
                  f"对齐打法剩 {hits(route['players'])} 局，完整名单 {hits(exact)} 局。", "",
                  f"- 首轮同打法 {route['games']} 席、{route['playerCount']} 人。{lead['level']} 级完整名单 {lead['exact']['games']} 席、{lead['exactPlayers']} 人。",
                  f"- 首轮发现 {time_of(lead['firstDetected']):%m/%d %H:%M}。本批最早可查 " +
                  " · ".join(filter(None, [first_game(lead["players"], "核心"), first_game(route["players"], "打法"), first_game(exact, "完整盘")]))]
        if study:
            scope = [proof(t["label"] + " " + describe(t["core"]), t["core"]["url"]) for t in study["tiers"] if t["core"]]
            if scope:
                lines.append("- " + "、".join(study["core"]) + "同场，不限等级。" + " · ".join(scope))
            selected = [m for m in profile["matches"] if m[0] in p["ids"]]
            if selected and min(m[3] for m in selected) >= 9 and len(selected) >= 3:
                lines.append(f"- 该玩家这 {len(selected)} 局都在 9 级及以上结算。低人口出局需要另查。")
            lines.append("- " + study["note"])
            if study.get("partners"):
                controls = [proof(x["label"] + " " + describe(x), x["url"])
                            for x in study["tiers"][0]["coreBreakdown"] if x["key"].startswith("partners")]
                if controls:
                    lines.append("- 钻石以上 · " + " · ".join(controls))
        lines.append("")
    if data["rounds"]:
        paired = sum(bool(r["paired"]) for r in data["rounds"])
        lines += ["## [逐波交手](index.html#rounds)", "",
                  f"已读 {len(data['rounds'])} 个交手回合，{paired} 个有双方视角。只作复盘，未计入阵容胜率。", ""]
        for example in data.get("cycles", []):
            for index in example:
                r = data["rounds"][index]
                win, lose = ("a","b") if r["result"] == "A" else ("b","a")
                text = f"{r['round']}　{r[win]['name']} 胜 {r[lose]['name']}"
                lines.append("- " + proof(text, r["url"]) + "　" +
                             (proof("另一视角", r["reverseUrl"]) if r.get("paired") else "单视角"))
            lines.append("")
    lines += ["## [补丁与复核](index.html#history)", ""]
    for item in data["history"]["movements"]:
        if item.get("expected"):
            lines.append(f"- {proof(item['name'], item['url'])} 单日均名从 {item['before']['mean']:.2f} 到首日 "
                         f"{item['first']['mean']:.2f}，最近 {item['latest']['mean']:.2f}。{item['outcome']}。")
    archive = data["history"]["backtest"]["archive"]
    if archive:
        latest = archive[0]
        graded = [x for x in latest["scored"] if x.get("d3")]
        if graded:
            lines.append(f"- 推荐回看 · {time_of(latest['at']):%m/%d %H:%M} 仓库快照中，{len(graded)}/{latest['total']} 条可比。"
                         f"第 3 天均名不高于 4.50 的有 {sum(x['d3']['mean'] <= 4.5 for x in graded)} 条。")
    lines += ["", "## [攻略复查](index.html#review)", ""]
    for g in data["history"]["review"]:
        for issue in g["issues"]:
            if issue["type"] in ("分组", "波动"):
                lines.append(f"- {proof(g['title'],g['url'])} {issue['text']}")
    lines += ["", "玩家记录按本人当局段位，专项按 MetaTFT 段位池。所有建议仅供复核，原攻略和推荐未改。"]
    return "\n".join(lines) + "\n"


def review_suggestions(path, data):
    """Only embed an explicitly selected, local, same-build notebook. Never publish it."""
    source = local_only(path)
    if source.stat().st_size > 8_000_000:
        raise ValueError("建议稿文件超过备份大小限制")
    raw = read(source)
    expected = f"tft-insights-{data['edition']}-{data['build']}"
    if not isinstance(raw, dict) or raw.get("key") != expected:
        raise ValueError("建议稿与研究版本不一致")
    entries = raw.get("entries")
    if not isinstance(entries, list) or len(entries) > 1000:
        raise ValueError("建议稿应使用本机草稿备份")
    fields = ("id", "title", "text", "internal", "proof", "status", "saved")
    stages = ("继续观察", "试写新阵", "补充变阵", "修正口径", "搁置")
    known = ({s["id"] for s in data["studies"]} | {"track."+r["id"] for r in data["leads"]}
             | {"guide."+g["sectionId"] for g in data["history"]["review"]})
    notes = {}
    for entry in entries:
        if (not isinstance(entry, dict) or not all(isinstance(entry.get(k), str) and len(entry[k]) <= 40000
                                                   for k in fields) or entry["status"] not in stages):
            raise ValueError("建议稿内容不完整")
        uid = entry["id"]
        if uid in notes:
            raise ValueError("建议稿含同一选题的多个版本")
        if uid not in known:
            continue
        time_of(entry["saved"])
        notes[uid] = {key: entry[key] for key in fields}
    if entries and not notes:
        raise ValueError("建议稿中没有本次选题")
    return list(notes.values())


def render(data):
    html = (TEMPLATES / "brief.html").read_text(encoding="utf-8")
    style = (TEMPLATES / "brief.css").read_text(encoding="utf-8")
    scripts = "\n".join((TEMPLATES / (name + ".js")).read_text(encoding="utf-8")
                        for name in ("base","stories","players","environment","paths","trace","history","desk"))
    # Even player names with a closing script tag must remain inert data.
    payload = compact(data).replace("<", "\\u003c").replace("\u2028","\\u2028").replace("\u2029","\\u2029")
    return html.replace("/* STYLE */", style).replace("/* LOGIC */", scripts).replace("/* RECORDS */", payload)


def compare_catalog(history, players):
    """Use the public directory from the scout batch for checking, never for overwriting a board."""
    by_id = {(row["sectionId"],row["teamId"]):row for row in players.get("catalog", [])}
    for guide in history["review"]:
        for board in guide["boards"]:
            found = by_id.get((guide["sectionId"],board["id"]))
            board["aligned"] = bool(found and sorted(found["units"]) == sorted(board["units"]))
            if not board["aligned"]:
                if by_id:
                    guide["issues"].append(dict(type="分组", text=board["name"] + " 线上名单与本地不一致，跳过换卡对照。"))
                continue
            board["stage"] = found["stage"]
            carries = [uid for r in found["roles"] if r["label"] in ("主C","主输出") for uid in r["units"]]
            if carries:
                board["carries"] = carries


def retain_swap_dates(directory, follow, studies):
    """Read only earlier successful swap checks from this frozen panel, never their stats."""
    from research_players_source import millis
    tracked = {r["id"]: r for r in studies["results"] if r["id"].startswith("follow.")}
    if not tracked:
        return
    start, end = millis(follow["start"]), millis(follow["asOf"])
    for path in directory.glob("*/report.json"):
        key = path.parent.name
        if not key.isdecimal() or not start < int(key) < end:
            continue
        prior = read(path)
        if (not prior.get("complete") or prior.get("errors") or
                any(prior.get(k) != studies[k] for k in ("patch", "build", "scope", "catalogAt")) or
                not prior.get("discoveryAt") or millis(prior["discoveryAt"]) != int(key) or
                not int(key) <= millis(prior["asOf"]) <= end):
            continue
        for previous in prior["results"]:
            row = tracked.get(previous["id"])
            if (not row or previous.get("status") != "complete" or
                    any(previous.get(k) != row[k] for k in ("sectionId", "teamId", "level")) or
                    any(sorted(previous[k]) != sorted(row[k]) for k in ("rosterIds", "originalIds", "coreIds"))):
                continue
            seen = previous.get("firstSeen")
            if seen and start < millis(seen) <= int(key):
                row["firstSeen"] = min(seen, row["firstSeen"], key=millis)
                row["firstDetected"] = min(prior["discoveryAt"], row["firstDetected"], key=millis)


def update_swaps(root, patch, players, tables, initial, follow, mode, limit):
    from research_recheck import swap_inputs
    from research_players_source import millis
    queries = swap_inputs(follow, initial["results"])
    if not queries:
        return initial
    if len(queries) > limit:
        raise ValueError(f"共有 {len(queries)} 张同位棋盘，请调整 --limit 后接续")
    folder = root / "recheck" / str(millis(follow["start"])) / "swaps" / str(millis(follow["asOf"]))
    source, target = folder / "input.json", folder / "report.json"
    batch = dict(patch=initial["patch"], build=initial["build"], asOf=follow["asOf"],
                 scope=initial["scope"], results=queries)
    if mode == "offline":
        if not target.is_file() or not source.is_file() or read(source) != batch:
            raise ValueError("本批缺少对应的换卡查数缓存。请用 --recheck resume --compare-swaps")
    else:
        atomic(source, compact(batch))
    cmd = [sys.executable, "-B", "-X", "utf8", str(SCRIPTS / "research_lineups.py"),
           "--input", str(source), "--output", str(target)]
    if mode == "offline":
        cmd.append("--offline")
    subprocess.run(cmd, cwd=SITE, check=True)
    result = read(target)
    if time_of(result["startedAt"]) < time_of(follow["asOf"]):
        raise ValueError("同位专项时间早于复查")
    refreshed = combine_studies(patch, players, tables, [result])
    if (refreshed["scope"] != initial["scope"] or
            {r["id"] for r in refreshed["results"]} != {q["id"] for q in queries}):
        raise ValueError("同位查数的筛选或名单不一致")
    def pair(row):
        return tuple(sorted(row["rosterIds"])), tuple(sorted(row["originalIds"]))
    fresh = {pair(r): r for r in refreshed["results"]}
    if len(fresh) != len(queries) or set(fresh) != set(map(pair, queries)):
        raise ValueError("同位结果与输入不符")
    retain_swap_dates(folder.parent, follow, refreshed)
    # Refresh the same comparison once. Keep unrelated panels and frozen scout evidence intact.
    kept = []
    for row in initial["results"]:
        latest = fresh.pop(pair(row), None)
        if latest and (latest["id"] != row["id"] or time_of(latest["batchAt"]) < time_of(row["batchAt"])):
            raise ValueError("同位对照与已有专项冲突，请用同一批底稿")
        kept.append(latest or row)
    kept.extend(fresh.values())
    if len({r["id"] for r in kept}) != len(kept):
        raise ValueError("同位对照 ID 重复")
    return dict(initial, results=kept, asOf=max((initial["asOf"], refreshed["asOf"]), key=time_of))


def package(root, studies_path, rounds_path=None, additions=(), *, recheck_mode=None, compare_swaps=False,
            table_limit=240, limit=22, trace_mode=None):
    patch, season = (read(SITE / "data" / (name + ".json")) for name in ("current-patch","season"))
    players, tables = (read(root / "players" / (name + ".json")) for name in ("report","tables"))
    studies = combine_studies(patch, players, tables, [read(studies_path), *map(read, additions)])
    history = read_history()
    from guide_stats_window import current_cohort
    if studies["scope"] != current_cohort(SITE / "data").window:
        raise ValueError("段位池或时间窗已调整，保留上次完整早报")
    if not history["active"] or history["build"] != patch["build"]:
        raise ValueError("公开仓批次未对齐，请核实后再出早报")
    compare_catalog(history, players)
    follow = None
    if recheck_mode:
        from research_recheck import recheck
        follow = recheck(root, recheck_mode, table_limit)
        if follow["start"] != players["asOf"]:
            raise ValueError("原批在复查期间发生变化，保留已有结果")
        if compare_swaps:
            studies = update_swaps(root, patch, players, tables, studies, follow, recheck_mode, limit)
        for row in follow["results"]:
            for game in row["evidence"]:
                game["loadout"] = game.pop("example")["units"]
    env = compare_tables(tables, history["review"], season, players["players"])
    if env["invalid"] or not env["tables"]:
        raise ValueError("整桌存在重复、未知弈子或缺席，请核验采集结果")
    leads = compress_leads(players["results"])
    add_board_changes([*leads, *studies["results"]])
    issues = {r["sectionId"]:r["issues"] for r in history["review"]}
    for item in studies["results"]:
        item["title"] = label(item)
        if item.get("sectionId") in issues and item["verdict"] in ("值得复核","有转复核","核对羁绊"):
            issues[item["sectionId"]].append({"type":"研究","text":item["title"]+"。"+item["note"],"study":item["id"]})
    gear_names = {}
    profiles = compress_players(players["players"], gear_names)
    signals = [subset(row, "id coreIds lobbies games firstSeen latestSeen inCatalog matchIds")
               for row in players.get("lobbySignals", [])]
    data = {"patch":patch["label"],"build":patch["build"],"edition":patch["seasonId"],"asOf":players["asOf"],
            "studyAt":studies["asOf"],"days":studies["scope"]["days"],"history":history,
            "assets":portraits(season),"leaders":players["beforeRecorded"],"leads":leads,"coverage":players["coverage"],
            "people":profiles, "gear":list(gear_names), "signals":signals, "scope":studies["scope"],
            "studies":studies["results"],"env":env,"rounds":[]}
    if follow:
        data["follow"] = follow
    if trace_mode:
        from research_trace import trace
        data["trace"] = trace(root, trace_mode, players)
        from research_trace_levels import add_levels
        add_levels(root, trace_mode, players, data["trace"])
    if rounds_path:
        from research_rounds import read_rounds, cycles
        data["rounds"] = read_rounds(read(rounds_path), patch, data["assets"])
        from research_players_stats import worn_items
        for record in data["rounds"]:
            for side in ("a", "b"):
                record[side]["loadout"] = sum(len(worn_items(u)) for u in record[side]["units"])
        data["cycles"] = cycles(data["rounds"])
    return data


def copy_round_images(rows, directory, out):
    for row in rows:
        for key in ("image","reverseImage"):
            if not row.get(key):
                continue
            source = directory / row[key]
            if source.is_symlink() or not source.is_file() or source.stat().st_size > 8000000:
                row.pop(key)
                continue
            image = source.read_bytes()
            target = local_only(out / "逐波原图" / row[key])
            if not image.startswith(b"\x89PNG\r\n\x1a\n"):
                raise ValueError("请检查回合截图格式")
            target.parent.mkdir(exist_ok=True,parents=True)
            if not target.exists():
                with target.open("xb") as stream:
                    stream.write(image)
            elif target.read_bytes() != image:
                raise ValueError("同名截图已存在且不同，请换目录复核")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path, help="仓库外的本机研究目录")
    parser.add_argument("--out", type=Path, help="早报输出目录，默认 root/brief")
    parser.add_argument("--studies", type=Path, help="已有专项报告，默认 root/studies/report.json")
    parser.add_argument("--also", action="append", type=Path, default=[], help="同构建的额外专项报告，按原查询分开显示")
    parser.add_argument("--rounds", type=Path, help="经复核的真实回合记录")
    parser.add_argument("--suggestions", type=Path, help="将本地同版备份的稿件作为建议稿供站主选用")
    sampling = parser.add_mutually_exclusive_group()
    sampling.add_argument("--collect", choices=("refresh","resume"), help="显式重采或接续，默认不联网")
    sampling.add_argument("--recheck", choices=("refresh","resume","offline"), help="固定原批玩家，只看截点后新开的局")
    parser.add_argument("--input", type=Path, help="追加研究名单，需与 --collect 同用")
    parser.add_argument("--priority", action="append", default=[], help="优先复查的玩家线索 ID，可重复")
    parser.add_argument("--trace-players", choices=("refresh","resume","offline"), help="按新打法在原样本外查找公开复玩者")
    parser.add_argument("--compare-swaps", action="store_true", help="一并复核相同原盘、同级同位置的新补位")
    parser.add_argument("--tables", type=int, default=240)
    parser.add_argument("--limit", type=int, default=22)
    args = parser.parse_args()
    if args.limit < 1 or args.tables < 1:
        parser.error("整桌和专项数量须为正整数")
    root = local_only(args.root)
    out = local_only(args.out or root / "brief")
    if args.compare_swaps and not args.recheck:
        parser.error("--compare-swaps 仅配合 --recheck 使用")
    if args.collect:
        if args.studies or args.also:
            parser.error("新采集不能混用旧专项报告")
        collect_inputs(args, root)
    elif args.input or args.priority:
        parser.error("选取名单只在显式采集时生效")
    data = package(root, args.studies or root / "studies/report.json", args.rounds, args.also,
                   recheck_mode=args.recheck, compare_swaps=args.compare_swaps, trace_mode=args.trace_players,
                   table_limit=args.tables, limit=args.limit)
    if args.suggestions:
        data["suggestions"] = review_suggestions(args.suggestions, data)
    if args.rounds:
        copy_round_images(data["rounds"], args.rounds.parent, out)
    html, markdown = render(data), summary(data)
    atomic(out / "index.html",html)
    atomic(out / "站主早报.md",markdown)
    print(f"{data['patch']} · {len(data['people'])} 人 · {len(data['studies'])} 个专项 · "
          f"{len(data['env']['tables'])} 桌 · {len(data['rounds'])} 次交手 · {out / 'index.html'}")


if __name__ == "__main__":
    try:
        main()
    except (ValueError,KeyError,OSError,subprocess.CalledProcessError) as exc:
        sys.exit("早报未替换。请核对输入文件和同版本采集状态。 " + str(exc))

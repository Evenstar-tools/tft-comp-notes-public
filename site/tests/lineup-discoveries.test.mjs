import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const site = fileURLToPath(new URL("../", import.meta.url));
function checkPython(source) {
  const windows = process.platform === "win32";
  const result = spawnSync(windows ? "py" : "python3",
    [...(windows ? ["-3"] : []), "-X", "utf8", "-B", "-c", [
      'import sys, runpy',
      'sys.path.insert(0,"scripts")',
      'globals().update(runpy.run_path("scripts/refresh-lineup-discoveries.py"))',
      source,
    ].join("\n")], { cwd: site, encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
}

test("discovery distinguishes a swap, a multi-card branch, a new board and an existing stage", () => {
  checkPython(String.raw`
b = {"units":list("abcdefg"),"stage":False,"roles":[{"label":"主C","units":["a"]},{"label":"主坦","units":["b"]}]}
assert nearest(list("gfedcba"), [b]) is None
assert nearest(list("abcdef"), [b]) is None
assert nearest(list("abcdefx"), [b])[0] == "single"
assert nearest(list("abcdexy"), [b])[0] == "multi"
assert nearest(list("abcdxyz"), [b])[0] == "new"
assert nearest(list("abcdexy"), [b, dict(b, units=list("abcdex"))])[0] == "multi"
assert nearest(list("defgxyz"), [b])[0] == "new"
assert nearest(list("defgxyz"), [b, dict(b,units=list("defgxyz"),stage=True)]) is None
# Extra units and duplicate item trait splits never pad the target roster.
row={"units_traits":"a&b|x","placement_count":[50,0,0,0,0,0,0,0]}
assert distribution([row],["a","b"]) == dict(games=50,mean=None,top4=None)
mixed=[row,dict(row,units_traits="a&b|y"),dict(row,units_traits="a&b&c|x")]
assert distribution(mixed,["a","b"]) == dict(games=100,mean=1,top4=1)
`);
});

test("discovery verifies the player's rank and time, deduplicates seats and saves the first observation by patch", () => {
  checkPython(String.raw`
c=current_cohort(DATA)
g=dict(set=c.set_name,queue=c.match_queue,patch=c.window['patch'],b_patch_version=c.window['b_patch'],
       __time=10,server="KR",match_id="KR_1",riot_id="Example#Tag",placement=1,
       rank="CHALLENGER",summoner_rating="GRANDMASTER I 320 LP")
assert filter_player(g,c,0,20)
for bad in [dict(__time=-1),dict(queue="1090"),dict(b_patch_version="other"),dict(summoner_rating="MASTER I 230 LP")]:
    assert not filter_player(dict(g,**bad),c,0,20)
a=dict(region="KR",name="A",matchId="KR_1",placement=5)
b=dict(a,placement=1,name="B")
assert evidence_counts([a,b,a,dict(a,matchId="KR_2")]) == dict(games=3,lobbies=2,playerCount=2)
older=dict(patch="x",results=[dict(roster=["a","b"],firstSeen="01",firstDetected="02")])
rows=[dict(roster=["b","a"],firstSeen="03")]
absorb_history(rows,older,"x","04")
assert rows[0]["firstSeen"]=="01" and rows[0]["firstDetected"]=="02"
rows=[dict(roster=["b","a"],firstSeen="03")]
absorb_history(rows,older,"y","04")
assert rows[0]["firstSeen"]=="03" and rows[0]["firstDetected"]=="04"
`);
});

test("discovery accepts numeric string levels and rejects extra seats, unverified players and duplicate rows", () => {
  checkPython(String.raw`
s=Scout.__new__(Scout)
s.c=current_cohort(DATA)
s.high=dict(s.c.window,rank="CHALLENGER,GRANDMASTER")
s.names={"a":"甲","b":"乙"}
s.api={"DA_A":"a","DA_B":"b"}
s.reverse={v:k for k,v in s.api.items()}
s.items={}
s.start,s.now=0,20
g=dict(set=s.c.set_name,queue=s.c.match_queue,patch=s.c.window['patch'],b_patch_version=s.c.window['b_patch'],
       __time=10,server="KR",match_id="KR_1",riot_id="Demo Name#Tag",placement=2,
       level="2",summoner_rating="GRANDMASTER I 250 LP",unit_tier_numitems=["DA_A_2_0","DA_B_1_0"],unit_buildNames=[])
s.explorer=lambda kind,params:[g,g,dict(g,match_id="KR_2",unit_tier_numitems=g["unit_tier_numitems"]+["DA_C_1_0"]),
                              dict(g,match_id="KR_3",summoner_rating="MASTER I 220 LP")]
rows,source,truncated=s.recent(("a","b"))
assert not truncated
assert len(rows)==1 and rows[0]["url"].endswith("/kr/Demo%20Name-Tag?match=KR_1")
assert "emblem_count" not in source and "tactician_item_count" not in source
`);
});

test("the all-level core does not force a five- or seven-cost flex unit", () => {
  checkPython(String.raw`
b={"units":["carry","tank","secondary","cheap"],"roles":[{"label":"主坦","units":["tank"]},{"label":"副C","units":["secondary"]}]}
cost={"carry":3, "tank":4, "secondary":3, "cheap":2,"expensive":5,"unlock":7,"new":1}
order=["expensive","unlock","carry","secondary","tank","new"]
assert broad_core("carry",order,b,cost,[b]) == ["carry","secondary","tank"]
assert broad_core("carry",order,None,cost,[b]) == ["carry","secondary","tank","new"]
`);
});

test("the offline discovery report checks the same eight seats and links used in daily review", () => {
  checkPython(String.raw`
report=read(OUTPUT)
# A later patch hides this editorial snapshot until the next manual review.
if report["build"] != current_cohort(DATA).build:
    sys.exit(0)
validate(report)
brief=summary(report)
assert all(r['firstSeen'] in brief and r['examples'][0]['url'] in brief for r in report['results'])
report['results'][0]['examples'][0]['lobby'].pop()
try:
    validate(report)
except ValueError as e:
    assert "同场席位" in str(e)
else:
    raise AssertionError("incomplete lobby accepted")
`);
});

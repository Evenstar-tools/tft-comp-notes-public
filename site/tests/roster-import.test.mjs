import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parseRoster, independentDraft, previewRosterFragment } from "../domain/roster-import.ts";
import { emptyTeam, teamText, usedPopulation } from "../domain/team.ts";
const data = JSON.parse(readFileSync(new URL("../data/season.json",import.meta.url),"utf8"));
const parse = input => parseRoster(input,data.units,data.items);
test("站主研究名单只预填本赛季有效棋子，拒绝重名、跨服和额外指令", () => {
  const read = hash => previewRosterFragment(hash, data.id, data.units);
  const ids = ["akali-true-damage","bard","ekko","galio","jax","nunu-willump","smeech","vi","yasuo"];
  const hash = "#roster=s19-live/" + ids.join(",");
  const { text, title } = read(hash);
  assert.equal(title, "");
  const label = "K/DA转芬妮 · 8级换日女&凯南";
  assert.deepEqual(read(hash + "&title=" + encodeURIComponent(label)), { text, title: label });
  for (const extra of ["", "x&save=1", "x&title=y", "%", "%0A", "x%0Avi", "<b>", "x".repeat(51)]) {
    assert.equal(read(hash + "&title=" + extra), undefined);
  }
  assert.deepEqual(parse(text).pieces.map(p => p.unitId), ids);
  for (const bad of ["s19-live/vi,vi", "s19-live/vi,unknown", "s19-pbe/vi", "s19/vi", "s19-live/vi/title", "s19-live/vi&save=1"]) {
    assert.equal(read("#roster=" + bad), undefined);
  }
});
test("a pasted list resolves names, English multiword names, aliases, stars and the two slots of Baron", () => {
  const p = parse("两星提莫、小炮、Ziggs ★★、Baron Nashor、K/DA阿卡丽");
  assert.deepEqual(p.errors,[]);
  assert.deepEqual(p.pieces.map(x=>[x.unitId,x.stars]),[["teemo",2],["tristana",1],["ziggs",2],["baron-nashor",1],["akali-kda",1]]);
  assert.equal(usedPopulation(p.pieces),6);
  for (const text of ["阿卡丽","错棋","小炮 小炮","提莫4星","阿卡丽（K/DA）、阿卡丽（真实伤害）","提莫 · 第5排第2格","提莫 · 第1排第1格\n小炮 · 第1排第1格"])
    assert.ok(parse(text).errors.length,text);
});
test("the editor's own exported roster round trips, including items, notes and named Akali form", () => {
  const pieces = parse("阿卡丽（K/DA） 2星 · 第3排第7格\n提莫 2星 · 第4排第3格 · 青龙刀、红霸符、虚空之杖").pieces;
  const base = {...emptyTeam(),name:"测试站位",notes:"满 900 热力后上提莫。",pieces};
  const parsed = parse(teamText(base,data.units,data.traits,data.items));
  assert.deepEqual(parsed.errors,[]); assert.deepEqual(parsed.pieces,pieces);
  assert.equal(parsed.name,base.name); assert.equal(parsed.notes,base.notes);
  const instrumentPositions = { maracas: 4, rainstick: 11 };
  const copied = independentDraft({...base,sectionId:"old",instrumentPositions},emptyTeam());
  assert.notEqual(copied.id,base.id); assert.equal(copied.sectionId,undefined);
  assert.ok(copied.pieces.every(p=>p.instanceId));
  assert.deepEqual(copied.instrumentPositions,instrumentPositions);
  assert.notEqual(copied.instrumentPositions,instrumentPositions);
  const early = { pieces: [{ ...copied.pieces[0], items: ["sword"] }], instrumentPositions: { maracas: 7 } };
  const stagedCopy = independentDraft({ ...copied, mainStage: "mid", stages: { early } }, emptyTeam());
  assert.equal(stagedCopy.mainStage, "mid");
  const extra = stagedCopy.stages.early;
  assert.deepEqual(extra.instrumentPositions, early.instrumentPositions);
  assert.notEqual(extra.pieces[0].instanceId, early.pieces[0].instanceId);
  extra.pieces[0].items.pop();
  assert.deepEqual(early.pieces[0].items, ["sword"]);
});

test("the editor imports player nicknames while retaining the requested stars", () => {
  const parsed = parse("岩雀、瞎子二星、米老鼠、男枪、酒桶、奥巴马二星");
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.pieces.map(piece => [piece.unitId, piece.stars]), [
    ["taliyah", 1], ["lee-sin", 2], ["smeech", 1], ["graves", 1], ["gragas", 1], ["lucian", 2],
  ]);
});

test("连写名单按完整别名切分，不吞失未识别字或歧义英雄", () => {
  const roster = parse("芬尼俄洛伊寒冰宝石鳄鱼布隆巴德加里奥努努");
  assert.deepEqual(roster.errors, []);
  assert.deepEqual(roster.pieces.map(p => p.unitId),
    ["seraphine", "illaoi", "ashe", "taric", "renekton", "braum", "bard", "galio", "nunu-willump"]);
  assert.ok(roster.pieces[1].position < 7 && roster.pieces[2].position >= 21);
  assert.ok(parse("寒冰错字布隆").errors.length);
  assert.ok(parse("寒冰阿卡丽").errors.length);
});

test("粘贴星级和装备时括号内的分隔符只属于该棋子", () => {
  const parsed = parse("三星寒冰（羊刀、无尽、轻语） 俄洛伊（板甲 狂徒），阿卡丽（K/DA）");
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.pieces.map(p => [p.stars, p.items.length]), [[3, 3], [1, 2], [1, 0]]);
  assert.equal(parsed.pieces[0].items[0], "TFT_Item_GuinsoosRageblade");
  for (const invalid of ["寒冰（羊刀、未知）", "寒冰（羊刀、无尽、轻语、帽子）", "寒冰（羊刀"]) assert.ok(parse(invalid).errors.length);
});

test("阵容文字往返保留同格替补星级装备、手摆乐器和像棋子行的备注", () => {
  const base = { ...emptyTeam(), name: "测试", notes: "提莫 · 第1排第1格",
    instrumentPositions: { maracas: 15, rainstick: 16, infernalIdol: 0 },
    pieces: parse("寒冰（羊刀）、宝石、鳄鱼").pieces };
  base.pieces[0].alternate = { instanceId: "old", unitId: "teemo", stars: 2, items: ["TFT_Item_SpearOfShojin"] };
  const result = parse(teamText(base, data.units, data.traits, data.items));
  assert.deepEqual(result.errors, []);
  assert.equal(result.notes, base.notes);
  assert.deepEqual(result.instrumentPositions, base.instrumentPositions);
  const draft = independentDraft({ ...base, ...result }, emptyTeam());
  const alt = draft.pieces[0].alternate;
  assert.notEqual(alt.instanceId, "old");
  assert.equal(alt.unitId, "teemo");
  assert.equal(alt.stars, 2);
  assert.deepEqual(alt.items, ["TFT_Item_SpearOfShojin"]);
  assert.ok(parse("替补 · 提莫 · 第1排第1格").errors.length);
});

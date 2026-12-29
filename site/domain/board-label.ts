// Small hexes use the same short names on the guide board and in a duel.
export const compactBoardNames: Readonly<Partial<Record<string, string>>> = {
  "renata-glasc": "烈娜塔", "nunu-willump": "努努", vladimir: "吸血鬼",
};

// Only remove a standalone level when the same population is already shown.
// A level in a decision like “8级追三星” is part of the instruction.
export function boardDetailName(name: string, level: number, title?: string) {
  const prefix = name.match(/^([一二三四五六七八九十\d]+)(?:级|人口)\s*(?:[·｜|]\s*|$)/);
  const repeated = prefix && (prefix[1] === String(level) || prefix[1] === "〇一二三四五六七八九十"[level]);
  const route = repeated ? name.slice(prefix[0].length) : name;
  return route === title ? "" : route;
}

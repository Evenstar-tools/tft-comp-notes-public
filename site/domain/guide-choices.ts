import type { Section } from "./document";
import { boardPublicSlugFor, guidePublicSlug } from "./guide-slugs.ts";
import { boardLevel } from "./guide-reading.ts";
import type { Team } from "./types";

// Only group reviewed alternatives. Roster similarity alone cannot distinguish a new carry or unlock.
type Substitution = { parent: string; alternatives: string[]; prompt: string };
const substitutions: Record<string, Substitution> = {
  "choreographer-draven-viego": {
    parent: "lv8-twisted-fate", alternatives: ["lv8-kaisa", "lv8-garen"], prompt: "没崔斯特留卡莎，缺前排留盖伦",
  },
  "rider-annie": { parent: "lv9-mel", alternatives: ["lv9-swain"], prompt: "梅尔没来，先补斯维因" },
  "ionic-jinx": {
    parent: "lv9-five-ionic-gwen", alternatives: ["lv9-leona-mundo", "lv9-jax-vi"], prompt: "蒙多先来，或武器和蔚都两星",
  },
  "choreo-ahri": { parent: "lv9-smeech", alternatives: ["lv9-mundo"], prompt: "前排扛不住，用蒙多换佛耶戈" },
  "choreo-ahri-alune": { parent: "lv9-alune", alternatives: ["lv9-nidalee"], prompt: "想留蒙多，用奈德丽换佛耶戈" },
  "juggernaut-taliyah": { parent: "lv9-mel", alternatives: ["lv9-vladimir"], prompt: "同阵换站位，吸血鬼站后排" },
  "bodyguard-jax-seraphine": { parent: "lv8", alternatives: ["lv8-vi"], prompt: "蔚来得早，先开双电子" },
};

// Leave unlocks, stage order, next-board navigation and old links intact.
const optionalStages: Record<string, string> = {
  "frontman-ashe": "lv7", "ionic-yunara": "lv7-shyvana", "guofeng-xayah": "95-lv10",
  "prodigy-baron": "95-lv10", "classical-jhin": "lv10-jazz-mf",
};

function ownerChoice(section: Section, board: Team) {
  return board.id === section.ownerPrimaryTeamId || section.webStageParents?.[board.id] ||
    board.pilotApplied || board.ownerBoardTitle || board.ownerNotes || board.ownerBlocks ||
    section.reroll?.stages.some(stage => stage.teamId === board.id && stage.directoryTitle);
}

export function optionalGuideStage(section: Section, board: Team) {
  return optionalStages[guidePublicSlug(section.id)] === boardPublicSlugFor(section, board.id) && !ownerChoice(section, board);
}

export function guideSubstitutions(section: Section, boards: Team[]) {
  const rule = substitutions[guidePublicSlug(section.id)];
  if (!rule) return;
  const parent = boards.find(board => boardPublicSlugFor(section, board.id) === rule.parent);
  if (!parent || ownerChoice(section, parent)) return;
  const alternatives = boards.filter(board => rule.alternatives.includes(boardPublicSlugFor(section, board.id)) &&
    boardLevel(section, board) === boardLevel(section, parent) && !ownerChoice(section, board));
  if (alternatives.length === rule.alternatives.length) return { parent, alternatives, prompt: rule.prompt };
}

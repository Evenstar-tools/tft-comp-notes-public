/**
 * Centralized public-snapshot ID aliases for S19 guides, legacy Feishu folders,
 * and authored content blocks referenced by business rules.
 *
 * Values intentionally stay identical to the published public-preview alias map
 * so existing URLs, bookmarks, and snapshot imports remain 100% compatible.
 */
export const GUIDE_SECTION_IDS = {
  /** 四古典烬 */
  classicalJhin: "sample-block-0051",
  /** 四国风霞 */
  guofengXayah: "sample-block-0214",
  /** 五杀天使 */
  pentakillKayle: "sample-block-0219",
  /** 四保镖烈娜塔 */
  bodyguardRenata: "sample-block-0122",
  /** 五天才玛尔扎哈 */
  prodigyMalzahar: "sample-block-0229",
  /** 七海洋扎克男枪 */
  oceanGraves: "sample-block-0251",
  /** 四主宰男枪 */
  juggernautGraves: "juggernaut-graves",
  /** 六主宰三五杀死歌 */
  juggernautKarthus: "sample-block-0988",
  /** 四安可伊泽瑞尔 */
  encoreEzreal: "sample-block-0254",
  /** 海洋艾希 */
  oceanAshe: "sample-block-0327",
  /** 五摇滚薇恩 */
  rockVayne: "sample-block-0338",
  /** 高能流行芬妮&炸弹 */
  hyperpopSeraphine: "sample-block-0420",
  /** 爵士金克丝 */
  jazzJinx: "sample-block-1110",
  /** 探戈爵士卡牌 95 */
  tangoJazzTwistedFate: "sample-block-1180",
  /** 三心之钢三经纪月男 95 */
  heartsteelManagerAphelios: "sample-block-1181",
  /** 双电子泽丽 */
  edmZeri: "sample-block-0235",
  threeJazzSmeech: "sample-block-0275",
  jazzPykeAurora: "sample-block-1090",
  showoffDraven: "sample-block-0407",
  choreographerDravenViego: "choreographer-draven-viego",
  /** K/DA妮蔻 */
  kdaNeeko: "sample-block-0464",
  /** K/DA伊芙琳&卡莎 */
  kdaEvelynn: "sample-block-0764",
  /** 非主流奇亚娜伊芙琳 */
  qiyanaEvelynn: "renegade-qiyana-evelynn",
} as const;

export const AD_GRAVES_BOARD_IDS = [
  "00000000-0000-4000-8000-000000001261",
  "00000000-0000-4000-8000-000000001262",
] as const;

export const JAZZ_XAYAH_BOARD_IDS = [
  "c0a97a32-a345-41f5-b26e-b8b201b0e21f",
  "d8a93948-f865-4f52-95e7-5e9d62286dbd",
] as const;

export const guideBoardMoves = [
  {
    from: "jazz-xayah",
    to: GUIDE_SECTION_IDS.guofengXayah,
    teamIds: JAZZ_XAYAH_BOARD_IDS,
  },
  {
    from: GUIDE_SECTION_IDS.pentakillKayle,
    to: "pentakill-mordekaiser",
    teamIds: ["09c6f57b-7de3-4a88-a5ad-487a47204fc9"],
  },
  {
    from: GUIDE_SECTION_IDS.oceanGraves,
    to: "juggernaut-graves",
    teamIds: [...AD_GRAVES_BOARD_IDS, "00000000-0000-4000-8000-000000000119"],
  },
  {
    from: "sample-block-0854",
    to: "yuumi-ahri",
    separateFamily: true,
    teamIds: ["49735d82-74c9-4609-8d0b-828844efeba7"],
  },
  {
    from: "sample-block-0854",
    to: "choreo-ahri-alune",
    teamIds: ["f4ce186b-90a8-44ac-996a-ea5a7e5af056", "6f41d2e8-3c8b-4a91-8e7a-2b5c4d190854"],
  },
] as const;

export const DRAVEN_VIEGO_BOARD_ID = "00000000-0000-4000-8000-000000001177";

export const KDA_SERAPHINE_LV7_BOARD_ID = "00000000-0000-4000-8000-000000000094";

export const ZERI_JAZZ_BOARD_ID = "00000000-0000-4000-8000-000000001275";

export const PYKE_GRAVES_BOARD_ID = "00000000-0000-4000-8000-000000000093";

export const LEGACY_FOLDER_IDS = {
  /** 次选成熟阵容 -> 八级运营 */
  levelEight: "sample-block-1067",
  /** 连胜成型阵容 -> 国风九五 */
  guofeng95: "sample-block-1064",
  /** 条件定阵阵容 -> 高能流行与天才慢搜 */
  hyperpopProdigyReroll: "sample-block-1065",
  /** PBE试阵 -> 芸阿娜慢搜 */
  yunaraReroll: "sample-block-1066",
} as const;

export const HYPERPOP_BLOCK_IDS = {
  opening: "sample-block-0101",
  rolling: "sample-block-0365",
  heat: "sample-block-0102",
  transition: "sample-block-0071",
  damage: "sample-block-0418",
  tank: "sample-block-0378",
  teemo: "sample-block-0040",
  jazzWhen: "sample-block-0255",
  jazzItems: "sample-block-0169",
} as const;

import type { Section } from "./document";
import { GUIDE_SECTION_IDS } from "./guide-identities.ts";

type GuideSlugs = { alias?: string; slug: string; boards: Record<string, string>; searchAliases?: Record<string, string[]> };

const jaxSeraphineAlias = "护卫贾克斯";

// Public URL names are permanent. Existing section and board IDs remain the data keys.
const guideSlugs: Record<string, GuideSlugs> = {
  "bodyguard-jax-seraphine": { slug: "bodyguard-jax-seraphine", alias: jaxSeraphineAlias, searchAliases: {
    "lv6": [jaxSeraphineAlias, "贾克斯芬妮", "芬妮武器", "护卫武器芬妮", "护卫贾克斯芬妮", "贾克斯萨勒芬妮", "Jax Seraphine Reroll"],
    "lv8-vi": ["武器芬妮蔚", "武器芬妮补蔚", "八级武器蔚"],
  }, boards: {
    "ffb93b66-c3cc-4630-8cf4-fef7a19055ee": "lv6",
    "8c724790-6c71-4a8f-a970-94a2250ea0ea": "lv7",
    "e666d64b-7672-4bb1-8cc4-5861f0ea29f2": "lv8",
    "3bb4bba6-3b41-4833-8c1a-6cc2a7d6fd7d": "lv9",
    "004b4b45-f45e-4b49-a043-d314b2176c96": "lv8-vi",
  } },
  "yuumi-aurora": { slug: "yuumi-aurora", searchAliases: {
    "lv8": ["悠米阿萝拉", "悠米阿罗拉", "猫咪阿萝拉", "猫咪兔子", "龙女悠米", "三离子猫咪"],
    "lv9": ["悠米史密奇", "猫咪史密奇"],
  }, boards: {
    "9a1d021b-fea0-4be8-b52c-a2f655ef025a": "lv8",
    "d4b88104-e034-469d-885d-a78200380294": "lv9",
  } },
  "swiftstriker-kayle": { slug: "swiftstriker-kayle", searchAliases: {
    "lv8": ["迅击凯尔", "四迅击天使", "炸弹人天使", "迅击鼓手凯尔", "法装天使"],
    "lv9": ["五迅击天使", "泽丽天使", "迅击泽丽"],
  }, boards: {
    "d185d4a2-479c-4b24-bfe4-9fe9493c9548": "lv8",
    "82cc69cc-89fa-4012-aa58-f2e94d2ec884": "lv9",
  } },
  "frontman-ashe": { slug: "frontman-ashe", searchAliases: {
    "lv6": ["主唱艾希", "芬妮寒冰", "芬尼寒冰", "俄洛伊寒冰", "寒冰主唱", "Frontman Ashe"],
  }, boards: {
    "a8a44d0a-6d94-4ac3-ab89-a5b69abcb10b": "lv6",
    "2228c717-f51c-4b9c-acd1-05f2b4c1e8b8": "lv7",
    "293e5ad1-8873-4e8d-b746-595182b46a89": "lv8",
    "ac438846-093e-4f61-b242-1b675657c32b": "lv9",
  } },
  "ocean-ashe-lulu": { slug: "ocean-ashe-lulu", searchAliases: {
    "lv6": ["冰露", "主宰艾希", "主宰冰露", "寒冰露露", "寒冰璐璐", "璐璐艾希", "露露艾希", "艾希露露", "双启动璐璐"],
    "lv8": ["四主宰艾希", "三海艾希璐璐", "四主宰璐璐艾希"],
  }, boards: {
    "e2b6876c-da3d-4d8f-9561-c1e4bd502ca0": "lv6",
    "a4a944d7-71ee-485f-b426-5a98b62c5772": "lv8",
  } },
  "sample-block-1110": { slug: "jazz-jinx", searchAliases: { "lv9-smeech": ["Jazz Jinx Yuumi"] }, boards: {
    "00000000-0000-4000-8000-000000001251": "lv9-smeech",
    "00000000-0000-4000-8000-000000001252": "lv8",
    "00000000-0000-4000-8000-000000001253": "lv9-rell",
  } },
  "sample-block-1060": { slug: "ocean-ekko-syndra", searchAliases: { "lv8-yuumi": ["四主宰海之歌艾克辛德拉"] }, boards: {
    "00000000-0000-4000-8000-000000001201": "lv8-yuumi",
    "00000000-0000-4000-8000-000000001202": "lv7",
    "00000000-0000-4000-8000-000000001203": "lv9-nidalee",
  } },
  "sample-block-0214": { slug: "guofeng-xayah", searchAliases: {
    "lv8-jazz": ["爵士国风霞", "爵士国风", "国风爵士", "2国风3爵士", "爵士霞", "爵士乐霞", "两国风霞", "巴德三爵士", "八级 · 巴德三爵士"],
    "lv9-jazz-smeech": ["爵士国风史密奇", "国风史密奇", "爵士霞史密奇", "九级 · 史密奇芮尔"],
    "lv9-miss-fortune": ["4国风", "4国风霞", "四国风九五", "国风女枪", "国风霞女枪", "四国风女枪"],
    "lv9-ionic-jinx": ["五离子四国风", "离子国风"],
    "lv9-hitmaker": ["四制作人国风", "4国风4制作人"],
    "lv8-yuumi": ["四国风悠米", "四国风霞悠米", "国风霞猫咪", "国风霞悠米"],
    "lv9-yuumi-rell": ["国风霞芮尔", "国风悠米芮尔"],
  }, boards: {
    "c0a97a32-a345-41f5-b26e-b8b201b0e21f": "lv8-jazz",
    "d8a93948-f865-4f52-95e7-5e9d62286dbd": "lv9-jazz-smeech",
    "80fbdbf5-0353-4628-b0b1-165b36196084": "lv9-hitmaker",
    "5495f31c-c02c-4670-b563-df71cf9cb074": "lv8-yuumi",
    "babcd0ee-adcf-4468-88a1-55a36b788a5c": "lv9-yuumi-rell",
    "00000000-0000-4000-8000-000000000015": "95-lv10",
    "00000000-0000-4000-8000-000000000037": "95-lv8",
    "00000000-0000-4000-8000-000000000070": "lv9-miss-fortune",
    "00000000-0000-4000-8000-000000000090": "lv9-ionic-jinx",
    "00000000-0000-4000-8000-000000000104": "95-lv9",
    "00000000-0000-4000-8000-000000000112": "lv9-jazz-nunu",
  } },
  "sample-block-0420": { slug: "hyperpop-ziggs", boards: {
    "00000000-0000-4000-8000-000000000042": "lv9-choreo",
    "d83f9ed7-b171-45c7-ab38-22840c872813": "lv8-garen",
    "00000000-0000-4000-8000-000000000096": "lv6",
  } },
  "sample-block-0229": { slug: "prodigy-baron", searchAliases: {
    "lv7": ["五天才阿木木", "五天才双三", "五天才玛尔扎哈阿木木"],
    "95-lv9": ["大龙95", "95大龙", "速九大龙", "两星玛尔扎哈开大龙"],
  }, boards: {
    "00000000-0000-4000-8000-000000000005": "lv7-open",
    "00000000-0000-4000-8000-000000000017": "lv7",
    "cfbd78c8-4f01-485f-8045-bcb096aa1b05": "lv8-leona",
    "00000000-0000-4000-8000-000000000071": "lv9-reroll",
    "a56a62e0-a4de-4986-9917-7acfaab6c105": "95-lv8",
    "0dd45d5d-496c-459b-9db2-8e05355bd6c2": "95-lv9",
    "cae04fb7-8a61-4ef2-8e86-b716e0b2fd13": "95-lv10",
  } },
  "sample-block-0764": { slug: "kda-evelynn", searchAliases: { "lv7": ["寡妇卡莎", "卡莎寡妇", "KDA寡妇", "100%的风头归我"] }, boards: {
    "00000000-0000-4000-8000-000000000025": "lv9-akali",
    "00000000-0000-4000-8000-000000000043": "lv7",
    "00000000-0000-4000-8000-000000000057": "lv8-leona",
  } },
  "sample-block-0254": { slug: "encore-ezreal", boards: {
    "00000000-0000-4000-8000-000000000050": "lv8",
    "00000000-0000-4000-8000-000000000052": "lv6",
    "00000000-0000-4000-8000-000000001109": "lv8-illaoi-shyvana",
  } },
  "sample-block-0243": { slug: "mosher-viego", boards: {
    "00000000-0000-4000-8000-000000000041": "lv7-4-mosher",
    "00000000-0000-4000-8000-000000000074": "lv7-6-mosher",
    "00000000-0000-4000-8000-000000000087": "lv8",
    "3356f4a8-25be-44b1-a0bf-702e866cfa63": "lv8-briar",
  } },
  "sample-block-0464": { slug: "kda-neeko", boards: {
    "9b4ff401-a78b-48ae-b895-9ac931684465": "lv9-ekko",
    "00000000-0000-4000-8000-000000000039": "lv8-akali",
    "00000000-0000-4000-8000-000000000053": "lv5",
    "00000000-0000-4000-8000-000000000113": "lv7-kaisa",
    "00000000-0000-4000-8000-000000000114": "lv8-ahri",
  } },
  "sample-block-0122": { slug: "bodyguard-renata", boards: {
    "e7e90230-9e32-438b-8bbe-68fef038874c": "lv8-seraphine",
    "00000000-0000-4000-8000-000000000023": "lv8-edm-jax",
    "00000000-0000-4000-8000-000000000044": "lv8-6-bodyguard",
    "00000000-0000-4000-8000-000000000046": "lv9-6-bodyguard",
    "00000000-0000-4000-8000-000000000048": "lv6",
    "00000000-0000-4000-8000-000000000058": "lv6-seraphine",
    "00000000-0000-4000-8000-000000000084": "lv9-jugg-jax",
    "00000000-0000-4000-8000-000000000099": "lv7-ahri",
    "00000000-0000-4000-8000-000000000118": "lv6-original",
  } },
  "sample-block-0407": { slug: "showoff-draven", searchAliases: {
    "lv7": ["赌德莱文", "大触德莱文", "德莱文布隆", "赌德莱文布隆"],
    "lv8-twisted-fate": ["4射德莱文", "四射德莱文", "四花式德莱文", "大触四射", "大触德莱文卡牌", "四花式大触德莱文"],
    "lv9-yuumi": ["九级大触德莱文"],
  }, boards: {
    "00000000-0000-4000-8000-000000000013": "lv7",
    "00000000-0000-4000-8000-000000000029": "lv8",
    "d4763e18-5131-499e-b203-16eb17b07bad": "lv8-twisted-fate",
    "9899baff-f6c1-4cf2-b7e0-4253423a81cc": "lv9-yuumi",
  } },
  "choreographer-draven-viego": { slug: "choreographer-draven-viego", searchAliases: { "lv7": ["德莱文佛爷", "佛爷德莱文", "德莱文佛耶戈", "佛耶戈德莱文", "琴吹唯德莱文", "琴吹唯"] }, boards: {
    "00000000-0000-4000-8000-000000001177": "lv7",
    "fbe3bfcb-cb2d-4811-badd-a4b3e983feb1": "lv8-kaisa",
    "15ba1611-9075-4e8d-8a51-50de11fb1a1c": "lv8-twisted-fate",
    "e19e0e15-8bb6-407f-848b-6b3e18ecd2ad": "lv8-garen",
    "8f034ab3-54b3-4d12-8223-5bd0bfffb799": "lv9-garen",
  } },
  "sample-block-0327": { slug: "ocean-ashe", searchAliases: { "lv8-zac-vi": ["鳄鱼艾希双追", "艾希鳄鱼双追"] }, boards: {
    "00000000-0000-4000-8000-000000000020": "lv6",
    "00000000-0000-4000-8000-000000000054": "lv6-jazz",
    "00000000-0000-4000-8000-000000000122": "lv8-zac-vi",
  } },
  "sample-block-1090": { slug: "jazz-pyke-aurora", searchAliases: {
    "lv8": ["牛牛阿萝拉"],
    "lv9-smeech": ["派克兔牛史密奇", "爵士派克史密奇", "兔牛史密奇", "派克史密奇"],
  }, boards: {
    "00000000-0000-4000-8000-000000001241": "lv8",
    "00000000-0000-4000-8000-000000001242": "lv9-rell",
    "ce19a29f-4453-466c-8ed4-b524d8928516": "lv9-smeech",
  } },
  "sample-block-0235": { slug: "edm-zeri", searchAliases: { "95-lv9": ["双电子泽丽 95"] }, boards: {
    "00000000-0000-4000-8000-000000000003": "95-lv8",
    "00000000-0000-4000-8000-000000000049": "lv9-miss-fortune",
    "00000000-0000-4000-8000-000000000105": "95-lv9",
    "00000000-0000-4000-8000-000000001275": "lv9-jazz",
  } },
  "sample-block-0251": { slug: "ocean-graves", searchAliases: { "lv9-pyke": ["非主流主宰男枪", "Renegade Juggernaut Graves", "ReneGraves"] }, boards: {
    "00000000-0000-4000-8000-000000000030": "lv9-ocean-pyke",
    "00000000-0000-4000-8000-000000000062": "lv7-zac",
    "00000000-0000-4000-8000-000000000075": "lv8-ashe",
    "00000000-0000-4000-8000-000000000076": "lv9-taliyah",
    "00000000-0000-4000-8000-000000000093": "lv9-pyke",
    "00000000-0000-4000-8000-000000000102": "lv9-ionic",
    "00000000-0000-4000-8000-000000000119": "lv8-pentakill-rock",
    "00000000-0000-4000-8000-000000001261": "4-jugg-graves",
    "00000000-0000-4000-8000-000000001262": "lv9-twisted-fate",
  } },
  "juggernaut-graves": { slug: "juggernaut-graves", searchAliases: {
    "4-jugg-graves": ["四主宰男枪", "四主宰 AD 男枪", "薇恩男枪", "Vayne Graves"],
    "lv8-pentakill-rock": ["闭环男枪", "凯尔男枪", "四主宰凯尔男枪"],
  }, boards: {
    "00000000-0000-4000-8000-000000001261": "4-jugg-graves",
    "00000000-0000-4000-8000-000000001262": "lv9-twisted-fate",
    "00000000-0000-4000-8000-000000000119": "lv8-pentakill-rock",
  } },
  "sample-block-0275": { slug: "jazz-smeech", searchAliases: { "lv9-kayle-locke": ["爵士凯尔", "爵士天使", "九级洛克凯尔", "三爵士五杀史密奇", "爵士乐天使史密奇"] }, boards: {
    "00000000-0000-4000-8000-000000000014": "lv8",
    "00000000-0000-4000-8000-000000000082": "lv9",
    "0fefbce5-45df-4a09-b2ea-60978adafe14": "lv9-kayle-locke",
  } },
  "sample-block-0367": { slug: "kda-seraphine", boards: {
    "99816bd6-efbd-4541-856b-6a0bf0def3a0": "lv8-akali",
    "fa58c8aa-702c-45cc-bc2d-75e78b8666ea": "lv9-ekko",
    "00000000-0000-4000-8000-000000000033": "lv5-early",
    "00000000-0000-4000-8000-000000000055": "lv6",
    "00000000-0000-4000-8000-000000000086": "lv5",
    "00000000-0000-4000-8000-000000000094": "lv7",
    "00000000-0000-4000-8000-000000000115": "lv6-early",
  } },
  "sample-block-0203": { slug: "ionic-yunara", boards: {
    "00000000-0000-4000-8000-000000000016": "lv5",
    "00000000-0000-4000-8000-000000000069": "lv5-no-kobuko",
    "f17f1c69-ba22-4477-9680-8fa09b4b6b66": "lv6-5-ionic",
    "b5bce8cb-2f60-45ac-a99c-35b3e44bfabe": "lv7-shyvana",
    "323e2a9e-0573-4d84-8389-846a29659e7e": "lv8-7-ionic",
    "57c1decb-f161-4a28-9c3f-e7183a781289": "lv9-jinx-vi",
  } },
  "sample-block-0020": { slug: "kda-lillia", boards: {
    "00000000-0000-4000-8000-000000000038": "lv8-6-bodyguard",
    "9b4479a2-b2c9-4a1a-9d33-47e628170f50": "lv9-vi",
    "00000000-0000-4000-8000-000000000056": "lv5-4-guardian",
    "00000000-0000-4000-8000-000000000072": "lv5",
    "00000000-0000-4000-8000-000000000091": "lv8",
    "afe59dfe-e62e-4490-ad62-6f26d93e0378": "lv8-evelynn-seraphine",
  } },
  "sample-block-0171": { slug: "lifeguard-renekton", searchAliases: { "lv8-ashe": ["救生员鳄鱼艾希", "鳄鱼艾希双C", "扎克三追", "鳄鱼艾希贾克斯"] }, boards: {
    "00000000-0000-4000-8000-000000000002": "lv8",
    "00000000-0000-4000-8000-000000000032": "lv6-seraphine",
    "00000000-0000-4000-8000-000000000079": "lv6",
    "00000000-0000-4000-8000-000000000100": "lv8-seraphine",
    "d78a44d5-edd8-4481-8efb-35333087cd33": "lv8-ashe",
    "6e00b313-8db2-492c-b7da-b97f0f6dad44": "lv9-zac-zeri",
  } },
  "sample-block-0466": { slug: "rider-annie", searchAliases: { "lv8-seven-ionic": ["七离子安妮", "七离子骑熊", "奎桑提骑熊安妮"] }, boards: {
    "00000000-0000-4000-8000-000000000035": "lv8",
    "00000000-0000-4000-8000-000000000088": "lv6",
    "41eb2d7f-98a7-4ded-b81d-2f093efb6ec5": "lv8-seven-ionic",
    "3668cf87-59d4-444c-ac9a-c3da39ea816a": "lv9-mel",
    "5fbffcf8-a789-40e9-848c-7d039e389b20": "lv9-swain",
    "fbfc0147-bc46-4fa4-a0a2-25b10bfcdb09": "lv8-five-ionic-ksante",
  } },
  "sample-block-0273": { slug: "bite-elise", boards: {
    "00000000-0000-4000-8000-000000000073": "lv5",
    "00000000-0000-4000-8000-000000000103": "lv8",
    "b2559fb0-7e2a-411d-a273-0877484997e9": "lv9-ionic",
  } },
  "sample-block-0064": { slug: "electric-kennen", searchAliases: {
    "lv8-6-bodyguard": ["六保镖凯南"],
    "lv8-vi": ["六保镖输出凯南", "六护卫芬妮凯南", "凯南芬妮蔚"],
  }, boards: {
    "691aac6f-de98-44de-bd17-8b1cc1779941": "lv7-seraphine",
    "4f7859cb-1ea7-4bfb-bbb4-69facba23a91": "lv8-vi",
    "32cda38e-af7a-4586-8da5-6ab3c2310bc9": "lv9-zeri",
    "00000000-0000-4000-8000-000000000012": "lv8-6-bodyguard",
    "00000000-0000-4000-8000-000000000040": "lv5",
    "00000000-0000-4000-8000-000000000045": "lv8",
    "00000000-0000-4000-8000-000000000047": "lv5-no-ekko",
    "00000000-0000-4000-8000-000000000081": "lv5-4-guardian",
  } },
  "sample-block-0281": { slug: "ranged-olaf", boards: {
    "00000000-0000-4000-8000-000000000051": "lv5",
    "00000000-0000-4000-8000-000000000097": "lv8",
    "79d655ba-08a3-4bab-aa78-d0e79110e2f3": "lv8-ocean",
    "8408938c-f54a-44ab-948a-49ec8f8c00c1": "lv9-ocean",
  } },
  "sample-block-0258": { slug: "haymaker-sett", boards: {
    "00000000-0000-4000-8000-000000000061": "lv8",
    "00000000-0000-4000-8000-000000000063": "lv5",
    "e37e7094-74df-4839-a1ca-e9005bbee85f": "lv9-heartsteel",
    "fa42ec77-c55b-45ac-89ca-822d172ae052": "lv8-seven-heartsteel",
  } },
  "sample-block-0307": { slug: "ionic-jinx", searchAliases: { "lv9-five-ionic-gwen": ["五离子格温", "离子火花格温", "五离子金克丝", "七离子拆五离子", "五离子金克斯", "五离子芮尔", "五离子奎桑提"] }, boards: {
    "00000000-0000-4000-8000-000000000007": "lv8",
    "00000000-0000-4000-8000-000000000031": "lv9",
    "c8b89ed3-59c9-407e-8991-26889b30a106": "lv9-five-ionic-gwen",
    "85073a6d-b61a-4174-8d1d-f44a780bbedd": "lv9-leona-mundo",
    "d064f9da-fa61-49fb-8771-d839beab61b9": "lv9-jax-vi",
  } },
  "pentakill-mordekaiser": { slug: "pentakill-mordekaiser", searchAliases: {
    "lv9": ["五杀铁男", "编舞铁男", "五杀三编舞", "五杀乐队莫德凯撒", "五杀莫德凯撒", "Pentakill Mordekaiser"],
    "lv9-tf-gnar": ["卡牌纳尔", "五杀卡牌", "卡牌铁男", "编舞铁男卡牌", "崔斯特纳尔"],
  }, boards: {
    "09c6f57b-7de3-4a88-a5ad-487a47204fc9": "lv9",
    "cfbbaee8-6385-4690-9e1f-328166f879da": "lv9-tf-gnar",
    "624ae249-b175-4512-9039-30f53e4c1aa6": "lv8",
  } },
  "sample-block-0219": { slug: "pentakill-kayle", searchAliases: {
    "lv8-locke": ["三迅击鼓手三摇滚恶魔洛克", "三迅击洛克", "摇滚洛克", "洛克天使"],
    "lv9-locke": ["洛克补芮尔", "九级洛克"],
  }, boards: {
    "00000000-0000-4000-8000-000000000019": "lv9-swain",
    "00000000-0000-4000-8000-000000000064": "lv8",
    "00000000-0000-4000-8000-000000000106": "lv9-pyke-zeri",
    "00000000-0000-4000-8000-000000000120": "lv8-jugg-zeri",
    "19b143ef-e315-4b8e-8081-31e13a6ec3f0": "lv8-locke",
    "7f18bb65-1662-403f-b1e2-fff9634c755f": "lv9-locke",
    "09c6f57b-7de3-4a88-a5ad-487a47204fc9": "lv9-mordekaiser",
  } },
  "sample-block-0051": { slug: "classical-jhin", searchAliases: { "lv10-jazz-mf": ["三爵士女枪", "三爵士厄运小姐", "十级女枪"] }, boards: {
    "00000000-0000-4000-8000-000000000006": "lv8-6-classical",
    "00000000-0000-4000-8000-000000000034": "lv9-miss-fortune",
    "00000000-0000-4000-8000-000000000059": "lv8",
    "00000000-0000-4000-8000-000000000083": "lv9-mf-carry",
    "00000000-0000-4000-8000-000000000905": "lv7",
    "00000000-0000-4000-8000-000000001138": "lv9-smeech",
    "3fa1c2c2-55f7-4875-a128-d6ad337be3fd": "lv10-jazz-mf",
  } },
  "sample-block-0006": { slug: "kda-ahri", boards: {
    "00000000-0000-4000-8000-000000000067": "lv8-ekko",
  } },
  "sample-block-0338": { slug: "rock-vayne", boards: {
    "00000000-0000-4000-8000-000000000068": "lv10-nunu",
    "00000000-0000-4000-8000-000000000078": "lv9-pyke",
    "00000000-0000-4000-8000-000000001283": "lv8",
    "afd26325-6c8d-4153-af37-de8310e5c48c": "lv9-shyvana",
  } },
  "sample-block-0411": { slug: "heartsteel-yone", boards: {
    "00000000-0000-4000-8000-000000000095": "lv8",
  } },
  "sample-block-1004": { slug: "ocean-zoe", boards: {
    "00000000-0000-4000-8000-000000001085": "lv9",
    "00000000-0000-4000-8000-000000001094": "lv8-6-spellweaver",
    "00000000-0000-4000-8000-000000001122": "lv8",
    "00000000-0000-4000-8000-000000001126": "lv6-4-spellweaver",
  } },
  [GUIDE_SECTION_IDS.juggernautKarthus]: { slug: "spellweaver-karthus", searchAliases: {
    "lv6-ap-reroll": ["安妮死歌酒桶芬妮", "死歌四追", "安妮死歌四追"],
    "lv8-ap-juggernaut": ["六主宰死歌", "纯法死歌", "三五杀死歌", "主宰卡尔萨斯", "主宰死歌"],
    "lv8-zac-taric": ["死歌扎克塔里克", "死歌扎克宝石"],
    "lv9-ap-mordekaiser": ["死歌铁男", "三五杀铁男"],
  }, boards: {
    "b5dcd80c-31c4-4267-8e18-5d35ed74c4f4": "lv6-ap-reroll",
    "fcf091d9-bc82-4502-b350-ef716a60637c": "lv8-ap-juggernaut",
    "b5fd60df-d90a-4be9-bf4c-def0f0e44361": "lv8-zac-taric",
    "6660c6fc-9086-4274-b2cb-4b908f1dab4d": "lv9-ap-mordekaiser",
  } },
  "sample-block-0870": { slug: "headliner-alune-yuumi", boards: {
    "449f6054-46e9-4bbd-ad34-5ea5b2c24a0d": "lv8",
    "00000000-0000-4000-8000-000000001167": "95-lv9",
  } },
  "sample-block-1020": { slug: "hitmaker-draven", searchAliases: {
    "lv7-amumu": ["赌卡莎", "卡莎阿木木", "三星卡莎阿木木", "花式卡莎阿木木", "卡莎木木"],
    "lv7-juggernaut": ["四主宰德莱文", "四主宰德莱文卡莎", "四主宰卡莎德莱文"],
  }, boards: {
    "e03d922e-b5be-490c-aaa2-374ec0dc94bd": "lv7-amumu",
    "9380b415-7d4d-4337-b64a-adc26c607249": "lv8-amumu",
    "0a69cbac-262f-49c9-a33c-758bc0876a86": "lv9-amumu",
    "00000000-0000-4000-8000-000000001158": "lv8-kaisa",
    "2c797a5f-2ed1-442c-86b9-f2fe48f39526": "lv8-vayne",
    "309fc538-9e63-43f5-a1b6-1472c320f278": "lv7-juggernaut",
    "2a56c741-65df-4714-8ad9-459dd6ecc00d": "lv8-juggernaut-vayne",
  } },
  "sample-block-0854": { slug: "choreo-ahri", searchAliases: {
    "lv8-flex": ["编舞师阿狸", "编舞阿狸", "编舞狐狸", "爵士阿狸", "双编舞阿狸", "阿狸盖伦", "阿狸梅尔", "编舞师阿狸Flex"],
    "lv9-smeech": ["编舞史密奇", "阿狸史密奇"],
  }, boards: {
    "f4ce186b-90a8-44ac-996a-ea5a7e5af056": "lv8-alune",
    "6f41d2e8-3c8b-4a91-8e7a-2b5c4d190854": "lv9-alune",
    "49735d82-74c9-4609-8d0b-828844efeba7": "lv8-yuumi",
    "b8f3e967-922d-4a3a-83c4-c62d111b208f": "lv8-flex",
    "1c6360bc-59b9-4134-98d3-3795b30cf53a": "lv9-smeech",
    "15c24377-750b-4417-882b-bd06020b8136": "lv9-mundo",
  } },
  "yuumi-ahri": { slug: "yuumi-ahri", searchAliases: {
    "lv9-smeech": ["猫咪狐狸史密奇", "猫狐九级", "悠米阿狸史密奇"],
    "lv8-yuumi": ["猫咪狐狸", "猫咪阿狸", "悠米阿狸", "阿狸悠米", "编舞阿狸悠米", "猫狐", "悠米狐狸"],
  }, boards: {
    "49735d82-74c9-4609-8d0b-828844efeba7": "lv8-yuumi",
    "df2db3e4-03a7-4406-a4f5-3b781a7e6ee9": "lv9-smeech",
  } },
  "choreo-ahri-alune": { slug: "choreo-ahri-alune", searchAliases: {
    "lv8-alune": ["阿狸拉露恩", "编舞狐狸", "编舞狐狸拉露恩", "编舞阿狸拉露恩", "八级阿狸拉露恩", "双经纪阿狸", "天才阿狸"],
    "lv9-alune": ["九级阿狸拉露恩", "阿狸拉露恩蒙多", "三经纪阿狸"],
    "lv9-nidalee": ["阿狸奈德丽", "阿狸豹女", "天才豹女", "编舞狐狸天才豹女"],
    "lv9-four-choreo": ["四编舞阿狸", "四编舞狐狸", "四编舞豹女", "阿狸奈德丽佛耶戈", "阿狸四编舞"],
  }, boards: {
    "f4ce186b-90a8-44ac-996a-ea5a7e5af056": "lv8-alune",
    "6f41d2e8-3c8b-4a91-8e7a-2b5c4d190854": "lv9-alune",
    "bf115920-cb06-4b4b-beaf-81a9895b16aa": "lv9-nidalee",
    "2b815c27-4f30-48a0-a5ee-9a9d08a6455c": "lv9-four-choreo",
  } },
  "smeech-tf-mundo": { slug: "smeech-tf-mundo", searchAliases: {
    "lv9": ["史特多", "史特多九五", "史密奇蒙多卡牌", "蒙多史密奇卡牌", "蒙多史米奇卡牌", "史密奇崔斯特蒙多", "桃子别烦我史特多"],
    "lv9-unlock": ["史特多解锁", "史特多开史密奇"],
    "lv10-zeri": ["史特多泽丽", "史特多补泽丽"],
  }, boards: {
    "fe8c5eb0-2168-49a0-8926-8a3ffe6ca38a": "lv9",
    "ac208916-cca6-48f2-b5d2-5e1f1ea086b1": "lv9-unlock",
    "0111221e-8cbb-4c89-9897-b8cc3b98c26c": "lv10-zeri",
  } },
  "sample-block-1180": { slug: "tango-twisted-fate", searchAliases: { "95-lv9": ["探戈爵士卡牌 95", "探戈爵士乐卡牌 95"], "lv9-smeech-vlad": ["史密奇卡牌", "吸血鬼卡牌", "爵士史密奇卡牌", "崔斯特弗拉基米尔"] }, boards: {
    "752a22a6-a1e1-4c6a-b4ab-a66ae4fc3b80": "95-lv9",
    "9294d9e9-bdbd-42c3-ae67-d1884a0198d6": "95-lv8",
    "6c279cdc-c5f2-4983-abc9-8fc4a463a2d4": "lv9-smeech-vlad",
    "74823877-3731-4b5b-8271-3d48df5ea911": "lv10-rakan",
  } },
  "sample-block-1181": { slug: "heartsteel-aphelios", searchAliases: {
    "95-lv9": ["七钢蒙多月男", "七钢补蒙多"],
    "lv9-ez-nunu": ["七钢补努努", "七心之钢努努月男", "七钢努努亚飞", "心之钢月男永恩", "七心之钢月男永恩", "七钢亚飞永恩", "七心之钢亚飞", "心之钢亚飞永恩", "七钢月男", "月男 95", "亚飞 95", "三心之钢三经纪月男 95"],
    "lv9-nunu": ["心之钢转努努", "努努月男永恩", "七钢双前排"],
  }, boards: {
    "af08f384-3f33-4469-a0b4-25ce8f6f105c": "lv9-ez-nunu",
    "83cebafb-502e-4f5d-8a17-db9871730b44": "95-lv9",
    "3f5c63e5-1ea1-4310-bbc0-9871308b936d": "95-lv8",
    "db0d4b33-b66d-41bb-9e62-1aa357e06d0b": "lv9-nunu",
  } },
  "vladimir-smeech": { slug: "vladimir-smeech", searchAliases: {
    "lv9": ["吸血鬼史密奇", "史密奇吸血鬼", "弗拉基米尔史密奇", "吸血鬼爵士", "吸血鬼爵士95", "爵士吸血鬼95", "吸血鬼九五", "巴德吸血鬼", "吸血鬼史米奇", "coloshiya", "koyui"],
    "lv8": ["吸血鬼爵士过渡"],
    "lv9-unlock": ["吸血鬼开史密奇"],
    "lv10-rakan": ["吸血鬼补洛"],
  }, boards: {
    "600858ba-f843-40e7-b967-3c27d36bece6": "lv9",
    "4d6104e3-713e-4681-b57c-1f561ce20c9c": "lv8",
    "c729eeb0-7789-4052-963e-3b326ba671b9": "lv9-unlock",
    "700d1da1-7cc0-4fb0-9ee4-c38b0924a03f": "lv10-rakan",
  } },
  "jazz-vladimir-zeri": { slug: "jazz-vladimir-zeri", searchAliases: { "lv9": ["爵士吸血鬼", "爵士弗拉基米尔", "吸血鬼泽丽", "Vlad Romance"], "lv8": ["爵士吸血鬼八级"] }, boards: {
    "4de5a5f1-f428-4fa0-a6dd-f50bc407f265": "lv9",
    "c19618a3-8e1f-4c56-9468-9c49d1d819a8": "lv8",
  } },
  "jazz-demon-vayne": { slug: "jazz-demon-vayne", searchAliases: { "lv9": ["爵士乐薇恩", "爵士薇恩", "爵士VN", "爵士乐VN", "摇滚爵士薇恩", "爵士史密奇薇恩"], "lv8": ["爵士薇恩八级", "巴德洛克薇恩"], "lv9-smeech-tf": ["卡奇九五", "卡奇95", "卡牌史密奇", "薇恩卡牌", "卡奇薇恩"] }, boards: {
    "a7c9e241-5b38-4d6f-9c1a-8e4b2d719039": "lv9",
    "b3e4f819-7a2c-4e51-8d3b-6c1a9f820039": "lv8",
    "9b6c4e0f-7361-4d29-bc11-d45984b7c5df": "lv9-smeech-tf",
  } },
  "juggernaut-taliyah": { slug: "juggernaut-taliyah", searchAliases: { "lv8": ["岩雀主宰", "主宰岩雀", "主宰塔莉垭", "安可塔利亚", "塔利亚悠米", "塔莉垭悠米", "猫岩", "六主宰岩雀", "主宰猫咪", "六主宰猫咪", "主宰悠米"], "lv9-mel": ["六主宰法系", "扎克猫咪岩雀", "六主宰塔莉垭", "双法吸血鬼", "岩雀吸血鬼双法"], "lv9-illbeats": ["四大触岩雀", "岩雀大触", "塔莉垭大触"], "lv9-vladimir": ["六主宰吸血鬼"] }, boards: {
    "6c5640b7-20cc-42c4-936b-9e6f90573ec2": "lv9-mel",
    "0d46e6e0-95ac-4126-8d1b-508ea1fbe121": "lv8",
    "a7407a4a-b5cc-486a-877e-cfd52c2379e7": "lv9-illbeats",
    "e44b90c4-8435-4f5e-b46c-e1b26fac6c05": "lv9-vladimir",
  } },
  "juggernaut-mage-taliyah": { slug: "juggernaut-mage-taliyah", searchAliases: {
    "lv8": ["六主宰双法", "6主宰双法", "主宰双法", "主宰双法岩雀", "主宰岩雀吸血鬼", "六主宰岩雀吸血鬼", "主宰吸血鬼岩雀", "主宰猫咪变种", "主宰猫咪变阵", "双法岩雀", "主宰双法吸血鬼"],
    "lv9-jhin": ["六主宰补烬", "主宰双法烬", "九级补烬", "岩雀吸血鬼烬", "六主宰双法烬", "六主宰双法九烬"],
  }, boards: {
    "a1236b9e-2c35-416a-8f50-4ab1e7215144": "lv8",
    "9b6c3f05-ad80-4677-ace2-9a316eaa3cf2": "lv9-jhin",
  } },
  "classical-vladimir": { slug: "classical-vladimir", searchAliases: {
    "lv9": ["四古典吸血鬼", "古典吸血鬼", "编舞吸血鬼", "四编舞吸血鬼", "古典编舞弗拉基米尔"],
    "lv8": ["三编舞吸血鬼"],
    "lv9-mel-nunu": ["梅尔努努", "梅尔努努吸血鬼"],
  }, boards: {
    "eb4614ad-18b3-40a0-aae3-cb530eb4e9c7": "lv9",
    "904fb1f9-7314-442e-bf60-58223de8e188": "lv8",
    "d7c25cca-e4bc-4d49-a4a9-21cf41e4bce6": "lv9-mel-nunu",
  } },
  "arcanist-taliyah-vladimir": { slug: "arcanist-taliyah-vladimir", searchAliases: { "lv8": ["隆吸水", "法师编舞岩雀吸血鬼", "法师编舞师岩雀吸血鬼"], "lv9-nidalee": ["隆吸水九级"] }, boards: {
    "14d668d4-7d3a-4445-a5b5-bfcfc6aa555b": "lv8",
    "1c4768e0-686a-495f-96f4-cda4348c8fdc": "lv9-nidalee",
  } },
  "mosher-yasuo-yone": { slug: "mosher-yasuo-yone", searchAliases: {
    "lv8": ["速八舞者永恩", "六舞者亚索", "六舞者永恩亚索", "6舞者亚索永恩"],
    "lv8-four": ["四舞者亚索", "四舞者永恩亚索", "4舞者亚索永恩"],
  }, boards: {
    "edad46b7-e909-4233-b0c5-79d6899db862": "lv8",
    "b6deaf8a-1398-4d23-b283-80d5cdc32084": "lv8-four",
  } },
  "true-damage-95": { slug: "true-damage-95", searchAliases: {
    "lv9": ["真伤95", "真实伤害九五", "三真伤史密奇", "真伤亚索", "爵士亚索", "真伤史密奇", "EvilKiddoo", "TheBeastKid"],
    "lv9-unlock": ["真伤九五留牌", "真伤95留牌", "真伤95开史密奇", "真伤95开史米奇"],
  }, boards: {
    "3f4c89ec-cd23-40ea-9811-6eb66f09214a": "lv9",
    "38b89d1b-701c-4376-9366-9835ca3cee69": "lv9-unlock",
  } },
  "true-damage-akali": { slug: "true-damage-akali", searchAliases: {
    "lv9": ["真实伤害亚索", "真伤亚索阿卡丽", "阿卡丽亚索"],
    "lv10-sona": ["真伤琴女", "挂机流真伤琴女", "真伤娑娜", "挂机流琴女", "阿卡丽亚索琴女", "真伤107"],
  }, boards: {
    "36fc3043-ae14-42b9-9bc0-259a61bf31ec": "lv8-sona",
    "21b012f6-e74f-4210-8e1d-d8cef5d75d57": "lv9-sona",
    "50102549-b80e-4c9b-8ba3-a4de5eb1d42b": "lv10-sona",
    "bace6643-9e7b-4b21-9ceb-36e58a535ee4": "lv9",
    "9ac0242d-2780-4c8e-856f-9d2a8c9a4bc7": "lv8",
  } },
  "arcanist-mel-vladimir": { slug: "arcanist-mel-vladimir", searchAliases: { "lv9": ["四法梅尔", "梅尔吸血鬼"] }, boards: {
    "1c424859-acec-469d-afda-be5244334c5d": "lv9",
    "86805d25-91a4-4fc1-89fc-ae4d92b5022d": "lv8",
  } },
  "renegade-qiyana-evelynn": { slug: "renegade-qiyana-evelynn", searchAliases: {
    "lv6": ["合奏奇亚娜", "合奏赌狗", "奇亚娜伊芙琳", "奇亚娜寡妇", "奇亚娜酒桶", "奇亚娜寡妇酒桶", "酒桶三追"],
    "lv7-graves": ["奇亚娜七级", "七级奇亚娜寡妇"],
    "lv8": ["四非主流奇亚娜伊芙琳", "八级奇亚娜寡妇", "Renegade Reroll", "Renegade Qiyana Evelynn"],
    "lv8-leona": ["奇亚娜日女", "奇亚娜蕾欧娜", "七星KDA奇亚娜"],
  }, boards: {
    "3ef809aa-be66-4eb0-872f-b44a9255cce0": "lv6",
    "2d07dc6c-5546-494e-94c4-dc5e8eb9f978": "lv7-graves",
    "595c947b-8eb0-4e81-bdcb-9ca1142638f1": "lv8",
    "c94b8687-91d0-4454-b124-c3b0e191d04c": "lv9",
    "ac128e8b-63fb-4935-ac81-072da4602c3b": "lv9-leona",
    "efe96e8d-1c3c-433e-a1f5-30036b01da0b": "lv8-leona",
  } },
  "renegade-qiyana-samira": { slug: "renegade-qiyana-samira", searchAliases: { "lv6": ["非主流奇亚娜", "赌奇亚娜莎弥拉"] }, boards: {
    "9c60581e-2adb-400b-be09-8e04fb2bdef2": "lv6",
    "69b58664-27f4-4404-b4fb-1475fe1583ff": "lv8",
  } },
  "true-damage-senna": { slug: "true-damage-senna", searchAliases: { "lv7": ["真伤赛娜", "赛娜艾克", "塞纳艾克"], "lv7-leona": ["赛娜双护卫", "塞纳双护卫"], "lv7-jazz": ["赛娜艾克爵士", "塞纳艾克爵士", "三真伤爵士", "爵士赛娜"], "lv8-heartsteel": ["心之钢赛娜", "三心之钢赛娜", "心钢赛娜", "三真伤心钢赛娜"], "lv7-five-true-damage": ["五真实伤害赛娜", "五真伤赛娜", "赛娜亚索阿木木", "赛娜阿木木", "真伤阿木木", "五真伤塞纳", "Sad Senna"] }, boards: {
    "cfd4c9e6-f92d-4fd6-819b-486ec2461c03": "lv7",
    "3f69e13a-ddcf-4d24-9a6d-1c0d5e1df4cb": "lv8",
    "51c9fe08-447f-41e6-9f1b-975cf5b6053e": "lv7-leona",
    "b1f9bd87-faeb-4d9d-85dd-05736d5f5b11": "lv7-jazz",
    "1ea232ff-d861-4584-a1af-6f2eeacbdd75": "lv9-mundo",
    "bbba1636-14ed-42cf-85fd-7d5b02ceca7f": "lv8-heartsteel",
    "2fb69b33-383b-428d-ab44-c370b784a0ea": "lv9-heartsteel-bard",
    "25351603-7061-4e01-bfe7-2c1181f3ebfa": "lv7-five-true-damage",
    "152e1480-2d40-47d0-a9c4-293a5818bd06": "lv8-five-true-damage",
    "ffa917ae-090a-4b16-a4ae-37345c9b3195": "lv9-five-true-damage",
  } },
  "jazz-bard": { slug: "jazz-bard", boards: {
    "adc7fda0-b310-467b-98dd-3bd0134610cf": "lv7",
    "6308c680-360d-4afe-8326-bdd5b4622582": "lv8",
  } },
  "ionic-prodigy-lux": { slug: "ionic-prodigy-lux", searchAliases: {
    "lv6": ["离子拉克丝"],
    "lv8-prodigy": ["五天才拉克丝", "天才拉克丝", "拉克丝蚂蚱", "拉克斯"],
  }, boards: {
    "a281cc9a-3387-42fb-b9e6-0146139e1069": "lv6",
    "7ca75194-155a-4f65-9d18-c27d7c8738dd": "lv8",
    "6000df27-f54e-47fe-a167-9eb09f0de970": "lv6-reroll",
    "832d93f7-e5c2-4079-8fd3-12758ff8332c": "lv7-prodigy",
    "2075556c-cb1f-48d5-8428-2ad3f262910b": "lv8-prodigy",
    "f1a251a5-b72c-40e2-b597-6f64a943790b": "lv9-mundo",
  } },
  "medley-sona": { slug: "medley-sona", searchAliases: { "lv10": ["107", "107琴女", "合奏琴女", "琴女", "娑娜", "合奏十七", "Sona Max Cap"] }, boards: {
    "5837173d-ab45-4aa7-a0d0-12958d68ff52": "lv9",
    "9583ca20-c0b0-4922-8990-b2f8bebd28be": "lv10",
  } },
  "juggernaut-trickshot-vayne": { slug: "juggernaut-trickshot-vayne", searchAliases: {
    "lv8": ["四主宰薇恩", "四主宰VN", "四花式薇恩", "主宰花式薇恩", "4主宰4花式VN", "4主宰4花式薇恩", "84薇恩", "主宰花式VN"],
    "lv8-pyke": ["派克薇恩", "派克副C薇恩"],
    "lv9-pyke": ["九级派克薇恩", "莎弥拉薇恩", "四主宰四花式派克"],
    "lv9-vi": ["四主宰花式蔚"],
  }, boards: {
    "e0b040c0-33fd-4518-ad07-ee92367599af": "lv8",
    "ec6aa6c4-de92-4201-8e08-81c935a8709c": "lv8-pyke",
    "f0f82999-ddbc-47e7-b111-9199774b1400": "lv9-pyke",
    "f477a01a-7cb2-42e6-ad33-0f4e6363f761": "lv9-vi",
  } },
  "bodyguard-tibbers": { slug: "bodyguard-tibbers", searchAliases: { "lv7": ["献祭安妮", "献祭熊", "小熊C", "六护卫提伯斯", "六护卫熊", "6护卫提伯斯"] }, boards: {
    "588ee5c5-dc9e-4d08-b6b8-b608295302c4": "lv7",
    "a5a320a8-de26-4228-8805-560058a23f20": "lv8",
    "0c3f638e-2edb-4e30-892e-7e733fd84dcb": "lv9",
  } },
  "heartsteel-ksante": { slug: "heartsteel-ksante", searchAliases: { "lv7": ["一枝独秀", "一支独秀", "一支独秀奎桑提", "独秀奎桑提", "心之钢奎桑提", "心钢奎桑提"] }, boards: {
    "9ecdd831-d278-4c8b-b9c9-b6688e4cb1ed": "lv7",
    "975fa594-33ac-45a7-bcec-f8e777dfde60": "lv8",
    "b529f308-7a55-408e-80c8-7f16f09700a9": "lv9",
  } },
};

const sectionIdsBySlug = new Map(Object.entries(guideSlugs).map(([id, guide]) => [guide.slug, id]));
const teamIdsBySlug = new Map(Object.entries(guideSlugs).map(([id, guide]) =>
  [id, new Map(Object.entries(guide.boards).map(([teamId, slug]) => [slug, teamId]))]));

function mappedSlug<T>(entries: Record<string, T>, id: string): T | undefined {
  return Object.hasOwn(entries, id) ? entries[id] : undefined;
}

export function guidePublicSlug(sectionId: string): string {
  return mappedSlug(guideSlugs, sectionId)?.slug ?? sectionId;
}

export function resolveGuideSectionId(idOrSlug: string): string {
  return sectionIdsBySlug.get(idOrSlug) ?? idOrSlug;
}

export function boardPublicSlug(sectionId: string, teamId: string): string {
  const guide = mappedSlug(guideSlugs, sectionId);
  return (guide && mappedSlug(guide.boards, teamId)) ?? teamId;
}

export function reservedGuideBoardSlugs(sectionId: string) {
  return Object.values(mappedSlug(guideSlugs, sectionId)?.boards ?? {});
}

type BoardSlugSection = Pick<Section, "id" | "boardSlugs">;

export function boardPublicSlugFor(section: BoardSlugSection, teamId: string): string {
  return (section.boardSlugs && mappedSlug(section.boardSlugs, teamId)) ?? boardPublicSlug(section.id, teamId);
}

export function resolveBoardTeamIdFor(section: BoardSlugSection, teamOrSlug: string | undefined): string | undefined {
  if (teamOrSlug === undefined) return;
  if (section.boardSlugs) {
    if (Object.hasOwn(section.boardSlugs, teamOrSlug)) return teamOrSlug;
    const match = Object.entries(section.boardSlugs).find(([, slug]) => slug === teamOrSlug);
    if (match) return match[0];
  }
  return resolveBoardTeamId(section.id, teamOrSlug);
}

export function guideAlias(sectionId: string) {
  return mappedSlug(guideSlugs, sectionId)?.alias;
}

export function guideBoardSearchAliases(sectionId: string, teamId: string): readonly string[] {
  const aliases = mappedSlug(guideSlugs, sectionId)?.searchAliases;
  return (aliases && mappedSlug(aliases, boardPublicSlug(sectionId, teamId))) ?? [];
}

export function resolveBoardTeamId(sectionId: string, teamOrSlug: string | undefined): string | undefined {
  return teamOrSlug === undefined ? undefined : teamIdsBySlug.get(sectionId)?.get(teamOrSlug) ?? teamOrSlug;
}

export function canonicalGuidePath(section: string | BoardSlugSection, teamId?: string, params?: Record<string, string | undefined>): string {
  const guide = typeof section === "string" ? { id: section } : section;
  const query = new URLSearchParams();
  if (teamId) query.set("team", boardPublicSlugFor(guide, teamId));
  for (const [key, value] of Object.entries(params ?? {})) {
    if (key !== "team" && value !== undefined) query.set(key, value);
  }
  const path = "/guides/" + encodeURIComponent(guidePublicSlug(guide.id));
  return path + (query.size ? "?" + query : "");
}

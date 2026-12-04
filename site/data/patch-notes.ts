import type { PatchReference } from "../domain/patch-reference";

// Numbers cover the star level or breakpoint named in each row.
export const patchReferences: PatchReference[] = [
  {
    id: "ranked-19-1b",
    edition: "s19-live",
    title: "S19 正式服 19.1b 热补",
    date: "2026-12-03",
    dateLabel: "国际服实装 · 北京时间",
    build: "6072346",
    source: { name: "Riot 19.1 热补公告", url: "https://teamfighttactics.leagueoflegends.com/en-us/news/game-updates/teamfight-tactics-patch-19-1/#mid-patch-updates" },
    highlights: [
      "合奏在 3–5 阶段的奖励价值降低，3–4 阶段掉落三费弈子的概率下降。",
      "三星萨勒芬妮技能伤害和阿狸狐火伤害下调。娑娜法力上限提高，客串 K/DA 回蓝降低。",
      "凯尔的圣剑额外伤害提高。永恩挥击更集中于主目标，挥击与最终斩击伤害提高。",
    ],
    groups: {
      "羁绊": [
        { name: "合奏", aliases: ["Collab"], values: [["3–5 阶段奖励价值", "原档", "下调"], ["3–4 阶段三费奖励概率", "原概率", "下调"]] },
      ],
      "弈子": [
        { name: "萨勒芬妮", unit: "seraphine", values: [["三星技能伤害（法强）", "1240", "1160"]] },
        { name: "阿狸", unit: "ahri", values: [["每团狐火伤害（法强）", "28/42", "27/40"]] },
        { name: "凯尔", unit: "kayle", values: [["每把圣剑额外伤害（法强）", "42/63", "45/68"]] },
        { name: "永恩", unit: "yone", values: [["主目标挥击占比", "50%", "60%"], ["每次挥击伤害", "40/60", "42/63"], ["最终斩击伤害", "185/280", "200/300"]] },
        { name: "娑娜", unit: "sona", values: [["客串 K/DA 时每 3 秒回蓝", "30", "22"], ["法力上限", "220", "240"]] },
      ],
      "修复": [
        { name: "锤石", unit: "thresh", values: [["被动沉醉", "可能无法正确生效", "修复"]] },
        { name: "薇恩", unit: "vayne", values: [["强化普攻特效", "命中后偶尔残留", "修复"]] },
        { name: "召唤物", values: [["小鬼移动", "移动到新格途中被眩晕会出现视觉抖动", "修复"]] },
        { name: "地狱偶像", values: [["先开启摇滚恶魔再选寄灭绝于偶像", "可能需要重新切换偶像才获得增益", "修复"]] },
        { name: "洛克与贝蕾亚", aliases: ["Locke", "Briar"], values: [["技能目标", "可能锁定无法被普攻选中的敌人", "修复"], ["洛克无需突进时的技能伤害", "可能错误", "修复"]] },
        { name: "棋盘", values: [["画面特效", "部分棋盘特效异常外溢", "修复"]] },
      ],
    },
  },
  {
    id: "ranked-19-1",
    edition: "s19-live",
    title: "S19 正式服 19.1",
    date: "2026-12-02",
    dateLabel: "国际服实装 · 北京时间",
    build: "6064718",
    source: { name: "Riot 正式服公告", url: "https://teamfighttactics.leagueoflegends.com/en-us/news/game-updates/teamfight-tactics-patch-19-1/" },
    highlights: [
      "升人口：7 升 8 需要 60 经验。准备上八搜牌时，先留够升人口后的启动钱。",
      "解锁：完成条件后，下次刷新商店最右侧会出现该弈子。解锁棋子仍与其他玩家共享卡池。",
      "装备：蓝霸符改为开战回蓝，泰坦的坚决叠满后给额外生命值，饮血剑在护盾触发后再加全能吸血。",
    ],
    groups: {
      "装备": [
        { name: "蓝霸符", values: [["开战触发", "额外攻击力和法强", "10 法力值"], ["法力回复", "5", "6"]] },
        { name: "泰坦的坚决", values: [["满层奖励", "10% 增伤", "15% 额外生命值"]] },
        { name: "饮血剑", values: [["护盾生命值比例", "30%", "25%"], ["护盾触发后", "—", "额外 15% 全能吸血"]] },
        { name: "朔极之矛", values: [["攻击力和法强", "15%", "18%"]] },
        { name: "离子火花", values: [["生命值", "250", "350"]] },
      ],
    },
  },
  {
    id: "pbe-final-balance-20261130",
    edition: "s19-pbe",
    title: "开服前最后一轮 PBE 预告",
    date: "2026-12-01",
    dateLabel: "设计师公告 · 北京时间",
    build: "待确认实装",
    source: { name: "Riot Truexy 公告", url: "https://x.com/TheTruexy/status/2127534160592138660" },
    highlights: [
      "解锁：锤石需要敌人累计沉醉 275 秒，较原先多 25 秒。史密奇的纹章选取条件调整。",
      "削弱：爵士每个羁绊提供的生命值降低，4 爵士增伤从 2% 降到 1.75%。史密奇、派克、编舞与高档花式射手下调。",
      "加强：伊泽瑞尔、玛尔扎哈、崔丝塔娜、凯尔与厄运小姐输出提高；盖伦、蕾欧娜和约里克前排加强。",
      "海克斯：救生员鳄鱼伤害下调，莉莉娅的我又蹦又唱加强。股东大会提高出金币概率。",
    ],
    observation: [
      "爵士终盘少了血量和增伤。按公告预判，8 级先用两星前排稳血，再看经济补高费或爵士。",
      "锤石晚开 25 秒，古典线留一手能直接上场的坦克。伊泽和蚂蚱来牌顺、装备对得上时可优先观察。",
    ],
    impacts: [
      { sectionId: "sample-block-0275", direction: "nerf", note: "爵士、史密奇和洛克都下调，凯尔普攻附伤加强。先用来得早的两星主 C 稳血再上九。" },
      { sectionId: "sample-block-0051", direction: "adjust", note: "锤石开得更晚、持续汲取变弱，女枪上限加强。先让两星前排接肉装，上九再看女枪。" },
      { sectionId: "sample-block-0254", direction: "buff", note: "伊泽瑞尔三星技能系数从 440 升到 460。伊泽和装备都来得顺，再走六级追三。" },
      { sectionId: "sample-block-0229", direction: "buff", note: "玛尔扎哈主技能加强。蚂蚱和坦装来得早可以留，男爵仍按实际解锁节奏补进。" },
      { sectionId: "sample-block-0171", direction: "nerf", note: "救生员技能伤害下调，拿到强化还要看鳄鱼数量和现有装备，再决定六级留多久。" },
      { sectionId: "sample-block-0854", direction: "adjust", note: "高编舞增伤降低，盖伦、蕾欧娜坦度提高。八级先做出两星前排，再决定补羁绊还是上九。" },
      { sectionId: "sample-block-1020", direction: "nerf", note: "三、四花式射手弹射伤害降到 30%。八级先补前排质量，再按来牌决定上四花式。" },
    ],
    groups: {
      "解锁": [
        { name: "锤石", unit: "thresh", values: [["敌人累计沉醉", "250 秒", "275 秒"]] },
      ],
      "羁绊": [
        { name: "编舞", aliases: ["Choreographer", "编舞师"], values: [["增伤", "6/10/15/20%", "6/9/13/18%"]] },
        { name: "高能流行", aliases: ["Hyperpop"], values: [["奖励池", "个别奖励出现错误", "修正奖励内容"]] },
        { name: "酷炫节拍", aliases: ["Illbeats"], values: [["出金币概率", "0–16%", "0–18%"], ["点数调整时机", "可在进入战斗阶段调整", "备战结束离场时自动分配，进入战斗后不可调"]] },
        { name: "爵士", aliases: ["Jazz", "爵士乐"], values: [["每个羁绊提供的生命值", "1.5/2.5/3%", "1/1.5/2%"], ["4 爵士增伤", "2%", "1.75%"]] },
        { name: "K/DA", values: [["点燃魔法伤害", "10% 最大生命值", "8% 最大生命值"]] },
        { name: "花式射手", aliases: ["Trickshot"], values: [["弹射伤害", "22/33/33%", "22/30/30%"]] },
        { name: "真实伤害", aliases: ["True Damage", "真伤"], values: [["500 层奖励 A", "45 金币＋光明幸运装备宝箱", "55 金币＋光明幸运装备宝箱"]] },
      ],
      "弈子": [
        { name: "芸阿娜", unit: "yunara", values: [["技能伤害（攻击力）", "13/20/30/50", "14/21/33/56"]] },
        { name: "吉格斯", unit: "ziggs", values: [["攻击附伤（法强）", "40/60/90/150", "37/56/84/143"]] },
        { name: "伊泽瑞尔", unit: "ezreal", values: [["技能伤害（攻击力）", "190/285/440", "200/300/460"]] },
        { name: "崔丝塔娜", unit: "tristana", values: [["技能伤害（攻击力）", "125/190/285", "135/205/310"]] },
        { name: "巴德", unit: "bard", values: [["技能伤害（法强）", "265/400/650", "265/400/690"], ["衰减后的最低伤害", "30%", "25%"]] },
        { name: "加里奥", unit: "galio", values: [["护盾（法强）", "325/400/550", "300/350/550"]] },
        { name: "玛尔扎哈", unit: "malzahar", values: [["主技能伤害（法强）", "260/390/625", "275/415/660"]] },
        { name: "拉露恩", unit: "alune", values: [["心之钢本命每次冲击伤害（法强）", "30/45", "35/52"]] },
        { name: "盖伦", unit: "garen", values: [["治疗（法强）", "350/400", "375/435"]] },
        { name: "蕾欧娜", unit: "leona", values: [["护盾（法强）", "600/750", "625/775"]] },
        { name: "洛克", unit: "locke", values: [["攻速", "0.90", "0.85"]] },
        { name: "凯尔", unit: "kayle", values: [["攻击附伤（法强）", "40/60", "45/67"]] },
        { name: "锤石", unit: "thresh", values: [["生命汲取（法强）", "80/100", "50/75"], ["初始治疗（法强）", "300/400", "320/440"]] },
        { name: "霞", unit: "xayah", values: [["每根羽毛伤害（攻击力）", "22/33", "23/35"]] },
        { name: "约里克", unit: "yorick", values: [["治疗（法强）", "440/525", "475/565"]] },
        { name: "厄斐琉斯", unit: "aphelios", values: [["飞轮伤害（攻击力）", "7/10", "8/12"]] },
        { name: "厄运小姐", unit: "miss-fortune", values: [["基础攻击力", "80", "85"], ["基础攻速", "0.80", "0.85"]] },
        { name: "奈德丽", unit: "nidalee", values: [["豹形态伤害（法强）", "140/210", "150/225"], ["人形态治疗（法强）", "325/500", "350/525"]] },
        { name: "派克", unit: "pyke", values: [["主要技能伤害（攻击力）", "320/515", "300/470"], ["次要技能伤害（攻击力）", "100/150", "90/135"]] },
        { name: "洛", unit: "rakan", values: [["技能伤害（法强）", "115/190", "125/210"], ["洛本尊击飞时长", "0.5 秒", "0.75 秒"]] },
        { name: "史密奇", unit: "smeech", values: [["纹章适配门槛（有效羁绊数）", "3", "1"], ["护盾（法强）", "250/375", "200/300"], ["每点节拍伤害（攻击力）", "12/18", "10/15"]] },
        { name: "娑娜", unit: "sona", values: [["技能伤害（法强）", "1650/2600", "1750/2750"], ["技能护盾（法强）", "250/500", "300/650"]] },
        { name: "弗拉基米尔", unit: "vladimir", values: [["小技能伤害（法强）", "120/180", "110/165"]] },
      ],
      "海克斯": [
        { name: "丶掷骰犭王人灬", aliases: ["High Rolling", "非主流"], values: [["最高掉落收益", "原上限", "下调"]] },
        { name: "股东大会", aliases: ["Stakeholder Management"], values: [["出金币概率", "40%", "50%"]] },
        { name: "股东大会+", aliases: ["Stakeholder Management+"], values: [["出金币概率", "40%", "50%"], ["所需金币", "20", "25"]] },
        { name: "我又蹦又唱", aliases: ["Dancin' n' Prancin'", "莉莉娅"], unit: "lillia", values: [["技能伤害（法强）", "200/300/450", "215/325/500"]] },
        { name: "救生员值班中", aliases: ["Lifeguard on Duty", "鳄鱼"], unit: "renekton", values: [["技能伤害", "55/85/135", "50/75/130"]] },
        { name: "棱彩任务 · 心之钢", aliases: ["Heartsteel"], values: [["所需物理伤害", "200,000", "175,000"], ["所需减免伤害", "160,000", "150,000"]] },
        { name: "棱彩任务 · 离子火花", aliases: ["Ionic Spark"], values: [["棱彩羁绊伤害", "500", "575"]] },
        { name: "双人 · Bulk Shipping 1/2/3", values: [["生命值", "100/200/500", "125/250/550"], ["攻速", "15/20/30%", "18/22/35%"]] },
        { name: "双人 · Experienced Shopper", values: [["初始金币", "4", "6"]] },
        { name: "双人 · Fast Cannon II", values: [["初始金币", "4", "7"]] },
        { name: "双人 · 搭档并肩 II", aliases: ["Partners United II"], values: [["每个羁绊提供的双抗", "2", "1.5"]] },
      ],
      "修复": [
        { name: "提莫", unit: "teemo", values: [["病毒伤害", "分类标记不正确", "标记为持续伤害"]] },
        { name: "格雷福斯", unit: "graves", values: [["冲刺", "偶尔会卡住", "修复"]] },
        { name: "双人 · Bulk Shipping", values: [["支援炮法球合成", "生命、攻速加成偶尔丢失", "正确继承加成"]] },
        { name: "凯南", unit: "kennen", values: [["英雄强化追踪器", "提示伤害不准确", "正确显示真实伤害"]] },
        { name: "塔莉垭", unit: "taliyah", values: [["返回己方棋盘时卖棋", "可能破坏解锁条件", "修复"]] },
        { name: "海滩流行", aliases: ["Beach Pop"], values: [["镜像棋盘召唤", "偶尔未召唤弈子", "修复"]] },
        { name: "部分三星五费", aliases: ["蔚", "泽丽"], values: [["技能", "可能异常输掉战斗或造成 0 伤害", "更新蔚、泽丽等弈子的相关技能"]] },
      ],
    },
  },
  {
    id: "pbe-6045507",
    edition: "s19-pbe",
    title: "PBE 19.1c 构建更新",
    date: "2026-11-28",
    dateLabel: "PBE1 实装 · 北京时间",
    build: "19.1.0.6045507",
    source: { name: "PBE1 实装对局", url: "https://matches3.metatft.com/PBE1_4537487353.json" },
    highlights: [],
    groups: {},
  },
  {
    id: "pbe-6035832",
    edition: "s19-pbe",
    title: "感恩节前 PBE 更新",
    date: "2026-11-25",
    dateLabel: "PBE1 实装 · UTC",
    build: "19.1.0.6035832",
    source: { name: "设计师公告", url: "https://bsky.app/profile/truexy-bot.bsky.social/post/3n35nkji6lr2w" },
    highlights: [
      "解锁：史密奇上调至 9 个非唯一羁绊、娑娜提至 20 次灵感、男爵乐器掉率下调，白嫖 7 费门槛全面提高。",
      "削弱：烬小提琴、泽丽激光、佛耶戈与贝蕾亚数值小砍，7 海之歌回蓝与国风画卷经验下调，K/DA 13 星晕眩缩至 0.8 秒。",
      "加强：5/7 摇滚地狱偶像法力缩短、重击与治疗大涨，离子每封信攻速升至 8%；梅尔、盖伦、德莱文、辛德拉、风女、豹女、月男与卡牌普涨。",
      "装备与海克斯：青龙刀（双攻 15%→18%）与狂徒（500→550）加强；大百宝袋、珠光莲花、潘朵拉回归，作弊码金币削弱、水乳交融移除主唱／主宰／护卫。",
      "小结：收紧 7 费白嫖与高上限 95，抬升摇滚、离子与多套中后期四／五费主 C，84 稳血节奏权重更高。",
    ],
    observation: [
      "二阶段能连胜、物理装能先合时，优先准备拉八搜烬、金克丝或薇恩。内瑟斯或希瓦娜先两星，就让她们接肉装稳血。",
      "史密奇提至 9 羁绊后，想蹭史密奇的 84／95 须提前留羁绊位；泽丽激光小砍后更吃高经济速九，八级别硬赌。",
      "吉格斯、可酷伯五级来得多就追三。七级能两星佛耶戈和贝蕾亚再留钱追，来牌少就存钱上八。",
    ],
    impacts: [
      {
        sectionId: "sample-block-0338",
        teamId: "00000000-0000-4000-8000-000000000078",
        direction: "buff",
        note: "5／7 摇滚偶像更快施法，重击和治疗都提高。八级优先让薇恩和约里克两星。",
      },
      {
        sectionId: "sample-block-0307",
        teamId: "00000000-0000-4000-8000-000000000007",
        direction: "buff",
        note: "离子每封信攻速提至 8%（仅小削棱彩波次），八级金克丝成型输出更稳，青龙刀与狂徒加强也让前排与副 C 收益。",
      },
      {
        sectionId: "sample-block-0275",
        teamId: "00000000-0000-4000-8000-000000000082",
        direction: "adjust",
        note: "史密奇解锁从 8 提至 9 非唯一羁绊，九级必须先临时挂一张心之钢凑满 9 羁绊开锁后再换下。",
      },
      {
        sectionId: "sample-block-0051",
        teamId: "00000000-0000-4000-8000-000000000059",
        direction: "nerf",
        note: "烬小提琴小砍、史密奇门槛变高，但莎弥拉伤害异常修复且青龙刀／狂徒加强，整体仍居 84 顶流，九级补女枪顺手凑满 9 羁绊。",
      },
      {
        sectionId: "sample-block-0235",
        teamId: "00000000-0000-4000-8000-000000000105",
        direction: "nerf",
        note: "泽丽激光系数下调（135%／200% → 125%／190%），八级硬赌容错更低，只在高经济速九局进；三爵士变阵九级须凑满 9 羁绊。",
      },
      {
        sectionId: "sample-block-0243",
        teamId: "3356f4a8-25be-44b1-a0bf-702e866cfa63",
        direction: "nerf",
        note: "佛耶戈剑伤与贝蕾亚治疗双抗同步小削，但底子仍在，七级追双三仍是赌狗前列，更吃顺牌与阿木木单顶站位。",
      },
    ],
    groups: {
      "解锁": [
        { name: "史密奇", unit: "smeech", guides: ["sample-block-0275", "sample-block-0051", "sample-block-1110"], values: [["同时激活的非唯一羁绊", "8 个", "9 个"]] },
        { name: "娑娜", unit: "sona", values: [["合奏弈子在玩家对战中获得灵感", "15 次", "20 次"]] },
        { name: "纳什男爵", unit: "baron-nashor", aliases: ["大龙"], guides: ["sample-block-0229"], values: [["商店男爵乐器", "原掉率", "略微降低出现概率"]] },
      ],
      "弈子": [
        { name: "莉莉娅", unit: "lillia", guides: ["sample-block-0464"], values: [["治疗法强系数（1／2／3／4 星）", "280／350／550／750", "305／375／575／775"]] },
        { name: "安妮", unit: "annie", guides: ["sample-block-0307"], values: [["护盾法强系数（1／2／3／4 星）", "350／400／550／725", "325／375／525／700"]] },
        { name: "俄洛伊", unit: "illaoi", values: [["治疗法强系数（1／2／3／4 星）", "275／325／525／850", "300／350／550／900"]] },
        { name: "古拉加斯", unit: "gragas", aliases: ["酒桶"], guides: ["sample-block-0464"], values: [
          ["每名三星 K/DA 友军的额外技能效果", "15%", "12%"], ["每秒治疗法强系数（1／2／3／4 星）", "56／61／68／77", "60／66／74／85"],
        ] },
        { name: "卢锡安", unit: "lucian", values: [["每发子弹攻击力系数（1／2／3／4 星）", "85%／130%／200%／340%", "90%／135%／205%／350%"]] },
        { name: "莎弥拉", unit: "samira", guides: ["sample-block-0051"], values: [
          ["每发子弹攻击力系数（1／2／3／4 星）", "38%／57%／86%／146%", "31%／47%／70%／119%"],
          ["实际伤害", "受异常影响偏低", "修复后净加强"],
        ] },
        { name: "萨勒芬妮", unit: "seraphine", aliases: ["芬妮"], guides: ["sample-block-0420", "sample-block-0367"], values: [["生成弈子", "原概率", "降低生成高价值弈子的概率"]] },
        { name: "巴德", unit: "bard", values: [["木灵伤害法强系数（1／2／3 星）", "245／365／590", "265／400／650"]] },
        { name: "贝蕾亚", unit: "briar", values: [["治疗法强系数（1／2／3 星）", "100／150／200", "80／120／160"], ["护甲／魔抗", "各 50", "各 45"]] },
        { name: "德莱文", unit: "draven", aliases: ["德子"], guides: ["sample-block-0407", "sample-block-1020"], values: [["漩涡每秒伤害的攻击力系数（1／2／3 星）", "115%／175%／275%", "125%／190%／300%"]] },
        { name: "赛娜", unit: "senna", values: [["技能攻击力系数（1／2／3 星）", "175%／265%／420%", "175%／265%／450%"]] },
        { name: "辛德拉", unit: "syndra", values: [["主目标伤害法强系数（1／2／3 星）", "330／495／790", "350／525／850"]] },
        { name: "佛耶戈", unit: "viego", guides: ["sample-block-0243"], values: [["每把剑的攻击力系数（1／2／3 星）", "28%／42%／67%", "26%／40%／63%"]] },
        { name: "盖伦", unit: "garen", values: [["治疗法强系数（1／2 星）", "300／350", "350／400"]] },
        { name: "烬", unit: "jhin", guides: ["sample-block-0051"], values: [["小提琴攻击力系数（1／2 星）", "27%／41%", "25%／38%"]] },
        { name: "洛克", unit: "locke", aliases: ["Locke"], values: [["普攻附加伤害法强系数（1／2 星）", "45／68", "50／75"]] },
        { name: "梅尔", unit: "mel", values: [["基础攻速", "0.75", "0.80"], ["主目标导弹比例", "60%", "70%"]] },
        { name: "永恩", unit: "yone", guides: ["sample-block-0411"], values: [
          ["普攻伤害系数（攻击力和法强取较高者，1／2 星）", "55／82", "58／87"],
          ["每次挥击伤害系数（攻击力和法强取较高者，1／2 星）", "38／57", "40／60"],
        ] },
        { name: "阿卡丽 · 真实伤害", unit: "akali-true-damage", values: [["炸弹范围伤害法强系数（1／2 星）", "620／930", "560／875"]] },
        { name: "厄斐琉斯", unit: "aphelios", values: [["技能攻击力系数（1／2 星）", "280%／420%", "315%／475%"]] },
        { name: "纳什男爵", unit: "baron-nashor", aliases: ["大龙"], guides: ["sample-block-0229"], values: [["召唤物每击攻击力系数（1／2 星）", "33%／50%", "35%／55%"]] },
        { name: "迦娜", unit: "janna", aliases: ["风女"], guides: ["sample-block-0214"], values: [["天风伤害法强系数（1／2 星）", "1800／2700", "1950／3000"]] },
        { name: "奈德丽", unit: "nidalee", aliases: ["豹女"], values: [["美洲狮形态每次猛扑的法强系数（1／2 星）", "125／185", "140／210"]] },
        { name: "派克", unit: "pyke", guides: ["sample-block-0251"], values: [["基础攻速", "0.9", "0.85"]] },
        { name: "娑娜", unit: "sona", values: [["主动伤害法强系数（1／2 星）", "1500／2400", "1650／2600"], ["主动护盾法强系数（1／2 星）", "250／450", "250／500"]] },
        { name: "崔斯特", unit: "twisted-fate", aliases: ["卡牌"], values: [["主目标伤害法强系数（1／2 星）", "100／150", "110／165"]] },
        { name: "弗拉基米尔", unit: "vladimir", aliases: ["吸血鬼"], values: [["客户端推荐装备", "莫雷洛秘典", "正义之手"]] },
        { name: "泽丽", unit: "zeri", guides: ["sample-block-0235"], values: [["每道激光的攻击力系数（1／2 星）", "135%／200%", "125%／190%"]] },
      ],
      "羁绊": [
        { name: "海之歌", aliases: ["Beach Pop"], guides: ["sample-block-0251"], values: [["5 海之歌攻速", "40%", "45%"], ["7 海之歌海风回蓝", "40", "30"]] },
        { name: "K/DA", guides: ["sample-block-0006", "sample-block-0464"], values: [["13 星晕眩", "1 秒", "0.8 秒"]] },
        { name: "离子火花", aliases: ["Ionic Spark"], guides: ["sample-block-0307"], values: [["每封信提供攻速", "7%", "8%"], ["棱彩波次伤害", "原伤害", "降低"]] },
        { name: "国风", aliases: ["Gu Feng"], guides: ["sample-block-0214"], values: [["灵兽画卷 10 级每胜经验", "250", "200"], ["灵兽画卷基础每胜经验", "6", "4"]] },
        { name: "摇滚恶魔", aliases: ["摇滚", "Rock"], guides: ["sample-block-0338"], values: [
          ["地狱偶像起始／最大法力（5／7 摇滚）", "30／90", "30／80"],
          ["地狱偶像重击伤害的攻击力系数（5／7 摇滚）", "90%／135%", "110%／175%"],
          ["地狱偶像重击治疗的法强系数（5／7 摇滚）", "75／100", "85／120"],
        ] },
        { name: "真实伤害", aliases: ["True Damage"], values: [
          ["双人模式 5 真伤治疗／经验", "2／2", "0／3"],
          ["棱彩任务遇到错误胜负", "中断有效重叠进度", "最多保留 1 次有效重叠进度"],
        ] },
        { name: "心之钢", aliases: ["Heartsteel"], values: [
          ["棱彩任务物理伤害", "220,000", "200,000"], ["棱彩任务魔法伤害", "110,000", "100,000"], ["棱彩任务减免伤害", "160,000", "150,000"],
        ] },
        { name: "五杀乐队", aliases: ["Pentakill"], guides: ["sample-block-0219"], values: [["棱彩任务：光明使者击杀", "65", "55"]] },
      ],
      "装备": [
        { name: "朔极之矛", aliases: ["青龙刀", "Spear of Shojin"], values: [["物理加成／法术加成", "各 15%", "各 18%"]] },
        { name: "光明版朔极之矛", aliases: ["希拉娜之矛", "光明朔极之矛", "光明青龙刀"], values: [["物理加成／法术加成", "各 30%", "各 35%"]] },
        { name: "冕卫", aliases: ["Crownguard"], values: [["生命值", "100", "150"], ["额外治疗和护盾效果", "25%", "20%"]] },
        { name: "狂徒铠甲", aliases: ["狂徒", "Warmog's Armor"], values: [["生命值", "500", "550"]] },
        { name: "光明版狂徒铠甲", aliases: ["狂徒之傲", "光明狂徒铠甲", "光明狂徒"], values: [["生命值", "1200", "1300"]] },
      ],
      "海克斯": [
        { name: "大百宝袋", aliases: ["Big Grab Bag"], values: [["可选状态", "停用", "重新启用"]] },
        { name: "珠光莲花", aliases: ["珠光莲花 I", "Jeweled Lotus"], values: [["可选状态", "停用", "重新启用"]] },
        { name: "珠光莲花 II", aliases: ["Jeweled Lotus II"], values: [["可选状态", "停用", "重新启用"]] },
        { name: "潘朵拉的装备 II", aliases: ["Pandora's Items II"], values: [["2-1 可选状态", "停用", "重新启用"]] },
        { name: "潘朵拉的装备 II++", aliases: ["Pandora's Items II++"], values: [["4-2 可选状态", "停用", "重新启用"]] },
        { name: "作弊码", aliases: ["Cheat Code"], values: [["第 2／3／4 阶段金币价值", "原价值", "降低"], ["未完成当前指令时", "中断有效重叠进度", "保留有效重叠进度"]] },
        { name: "电火花 II", aliases: ["Electrocharge II"], values: [["伤害", "65–120", "55–110，并修复伤害异常"]] },
        { name: "各绽异彩，光芒万丈", aliases: ["永燃更亮", "Forever Burning Brighter"], values: [["每档所需礼物", "30", "50"]] },
        { name: "丶掷骰犭王人灬", aliases: ["High Rolling"], values: [["击杀掉落", "原概率", "提高"]] },
        { name: "三相庇护", aliases: ["无尽护盾", "Infinity Protection"], values: [["金币", "3", "5"], ["护盾", "12%", "15%"]] },
        { name: "稀有珍藏", aliases: ["稀有收藏", "Rare Collection"], values: [["每解锁一名弈子获得的生命值", "50", "40"]] },
        { name: "叫嚣着狂乱的极致", aliases: ["Running Wild"], values: [["生命值", "100", "30"]] },
        { name: "我欲成仙", aliases: ["The Immortal Journey"], values: [["金币", "6", "10"]] },
        { name: "羁绊天梯", aliases: ["羁绊阶梯", "Trait Ladder"], values: [["9／13 个羁绊的奖励", "原奖励", "降低"]] },
        { name: "赶海", aliases: ["发掘宝藏", "Unearthed Treasure"], values: [["掉落", "原概率", "提高"]] },
        { name: "水乳交融", aliases: ["团结一心", "We Stick Together"], values: [["可提供的羁绊", "含主唱、主宰、护卫", "移除主唱、主宰、护卫"]] },
      ],
      "奇遇": [
        { name: "超级巨星", aliases: ["巨星", "Superstar"], values: [["复制初始弈子的间隔", "2 场战斗", "2 场玩家战斗"]] },
      ],
    },
  },
  {
    id: "pbe-6028987",
    edition: "s19-pbe",
    title: "PBE 19.1c 环境观察",
    date: "2026-11-24",
    dateLabel: "PBE1 实装 · UTC",
    build: "19.1.0.6028987",
    source: { name: "设计师公告", url: "https://x.com/TheTruexy/status/2125291417765572776" },
    highlights: [
      "解锁：锤石沉醉门槛缩至 250 秒，四古典八级成型更快，但锤石自身治疗量小砍。",
      "削弱：伊泽瑞尔技能、男枪子弹攻击特效、烈娜塔强化沉醉时长同步下调，玛尔扎哈施法需要多攒 5 点法力。",
      "羁绊：高能流行高档奖励大幅提前至 2,400–3,750 热度，原 6,200 档终极奖励在 3,750 即可拿到。",
      "小结：削弱过强低费与男枪爆发，提速锤石解锁并压低高能高档门槛。",
    ],
    observation: "五摇滚薇恩、七海男枪与七离子金克丝稳居 84 前列；伊泽瑞尔削后掉出推荐线，双电子泽丽吃高经济速九，八级先看主 C 与主坦能否两星再决定上九。",
    groups: {
      "解锁": [
        { name: "锤石", unit: "thresh", values: [["敌人累计沉醉时间", "275 秒", "250 秒"]] },
      ],
      "弈子": [
        { name: "伊泽瑞尔", unit: "ezreal", values: [["技能攻击力系数（1／2／3 星）", "210%／315%／475%", "190%／285%／440%"]] },
        { name: "烈娜塔·戈拉斯克", unit: "renata-glasc", values: [["对低星敌人的沉醉时长", "9 秒", "6 秒"]] },
        { name: "玛尔扎哈", unit: "malzahar", values: [["起始／最大法力", "0／50", "0／55"]] },
        { name: "格雷福斯", unit: "graves", values: [["每发子弹的攻击特效效率", "80%", "60%"]] },
        { name: "锤石", unit: "thresh", values: [["治疗法强系数（1／2 星）", "350%／450%", "300%／400%"]] },
      ],
      "羁绊": [
        { name: "高能流行", values: [
          ["奖励所需热度", "2,500／2,900／3,350／4,100／4,800", "2,400／2,650／2,900／3,300／3,750"],
          ["600 热度奖励", "微型英雄复制器", "次级英雄复制器"],
          ["最终奖励", "6,200 热度", "3,750 热度"],
        ] },
      ],
    },
  },
  {
    id: "pbe-6018196",
    edition: "s19-pbe",
    title: "PBE 11/23 更新 · 薇恩和铁男解锁",
    date: "2026-11-23",
    dateLabel: "PBE1 实装 · UTC",
    build: "19.1.0.6018196",
    source: { name: "设计师公告", url: "https://x.com/TheTruexy/status/2124948130936541578" },
    highlights: [
      "解锁：薇恩改看七级摇滚／花式不同名弈子合计 5 星，五杀铁男解锁由 10 星降至 9 星。",
      "加强：薇恩、女枪、男枪、凯尔技能普涨，7 摇滚技能伤害提至 650（5 摇滚不变）。",
      "削弱：泽丽激光、芬妮额外音符、狗头治疗与 K/DA 15 星伤害下调，高能 200 热度奖励降级。",
      "小结：放宽薇恩与铁男解锁，抬升物理 84 路线，压低泽丽与低费赌狗上限。",
    ],
    observationStats: [
      { name: "四古典烬", games: 1888, mean: 4.03 },
      { name: "七离子金克丝", games: 3183, mean: 4.10 },
      { name: "薇恩＋约里克", games: 1132, mean: 4.14 },
      { name: "薇恩＋斯维因", games: 1495, mean: 4.57 },
      { name: "双电子泽丽", games: 3906, mean: 4.94 },
    ],
    observation: "七级先确认能解锁薇恩，按先来的前排选路线。女枪虽有加强，同一张九级棋盘互换三件装备的样本还少。",
    groups: {
      "解锁": [
        { name: "薇恩", unit: "vayne", aliases: ["VN"], guides: ["sample-block-0338", "sample-block-0407"],
          values: [["七级及以上", "激活摇滚恶魔出战 3 回合", "摇滚恶魔或花式射手的不同名弈子合计 5 星"]] },
        { name: "莫德凯撒", unit: "mordekaiser", aliases: ["铁男"], guides: ["sample-block-0219"],
          values: [["五杀乐队不同名弈子星级总和", "10 星", "9 星"]] },
      ],
      "弈子": [
        { name: "薇恩", unit: "vayne", aliases: ["VN"], guides: ["sample-block-0338", "sample-block-0407"],
          values: [["技能攻击力系数（1／2／3 星）", "165%／250%／2000%", "175%／265%／2400%"]] },
        { name: "厄运小姐", unit: "miss-fortune", aliases: ["女枪", "MF"], guides: ["sample-block-0051"],
          values: [["技能攻击力系数（1／2 星）", "140%／210%", "150%／225%"]] },
        { name: "泽丽", unit: "zeri", guides: ["sample-block-0235"],
          values: [["激光攻击力系数（1／2 星）", "145%／215%", "135%／200%"]] },
        { name: "格雷福斯", unit: "graves", aliases: ["男枪"], guides: ["sample-block-0251"],
          values: [["技能攻击力系数（1／2 星）", "40%／60%", "42%／63%"]] },
        { name: "凯尔", unit: "kayle", aliases: ["天使"], guides: ["sample-block-0219"],
          values: [["剑刃伤害（1／2／3 星）", "37／55／400", "42／63／480"]] },
        { name: "内瑟斯", unit: "nasus", aliases: ["狗头", "烈娜塔"], guides: ["sample-block-0122"],
          values: [["自身每秒治疗（2／3 星）", "150／250", "130／225"], ["友军每秒治疗（2／3 星）", "35／60", "30／50"]] },
        { name: "萨勒芬妮", unit: "seraphine", aliases: ["芬妮"], guides: ["sample-block-0420", "sample-block-0367"],
          values: [["明日新星的额外音符", "8 个", "6 个"]] },
      ],
      "羁绊": [
        { name: "摇滚恶魔", aliases: ["摇滚", "Rock"], guides: ["sample-block-0338"],
          values: [["技能伤害（5／7 摇滚）", "450／600", "450／650"]] },
        { name: "高能流行", aliases: ["Hyperpop"], guides: ["sample-block-0420"],
          values: [["200 热度奖励", "1 个次级英雄复制器", "1 个微型英雄复制器＋1 金币"]] },
        { name: "K/DA", guides: ["sample-block-0764", "sample-block-0464", "sample-block-0006"],
          values: [["15 星的目标生命值伤害", "12%", "10%"]] },
      ],
      "海克斯": [
        { name: "棱彩巡演：五杀乐队+", aliases: ["Pentakill Prismatic Tour+"], guides: ["sample-block-0219"],
          values: [["赠送的奥拉夫", "二星", "一星"]] },
        { name: "棱彩巡演：K/DA+", aliases: ["K/DA Prismatic Tour+"], guides: ["sample-block-0764"],
          values: [["次级／微型英雄复制器", "各 2 个", "各 1 个"]] },
      ],
      "装备": [
        { name: "K/DA纹章", aliases: ["K/DA Emblem"], guides: ["sample-block-0367"],
          values: [["生命值", "150", "100"], ["攻击力／法术强度", "各 15%", "各 10%"]] },
      ],
    },
  },
  {
    id: "pbe-6014015",
    edition: "s19-pbe",
    title: "PBE 19.1a 真实伤害热补",
    date: "2026-11-22",
    dateLabel: "PBE1 实装 · UTC",
    build: "19.1.0.6014015",
    source: { name: "设计师公告", url: "https://x.com/TheTruexy/status/2124320104158752970" },
    highlights: [
      "解锁：真伤阿卡丽门槛降至 320 珠光贵气，B 面落败给 20 基础珠光、获胜仅扣 20%（原 50%），断败惩罚大减。",
      "海克斯：金色强化「数星星」已从本构建移除。",
    ],
    observation: "真伤 B 面断败的损失降低，前排能稳血就继续上质量。九级再考虑用真伤阿卡丽提高上限。",
    groups: {
      "解锁": [{ name: "阿卡丽 · 真实伤害", unit: "akali-true-damage", values: [["解锁珠光贵气", "350", "320"]] }],
      "羁绊": [{ name: "真实伤害", values: [["B 面落败基础珠光贵气", "14", "20"], ["B 面每层连败额外珠光贵气", "6", "4"], ["B 面获胜扣除比例", "50%", "20%"]] }],
    },
  },
  {
    id: "pbe-19-1a",
    edition: "s19-pbe",
    title: "PBE 19.1a 环境观察",
    date: "2026-11-22",
    dateLabel: "首批对局 · UTC",
    build: "19.1.0.6013636",
    source: { name: "对局样本", url: "https://matches3.metatft.com/PBE1_4536437974.json" },
    highlights: [],
    groups: {},
  },
  {
    id: "pbe-day-2",
    edition: "s19-pbe",
    title: "PBE 次日更新",
    date: "2026-11-20",
    dateLabel: "公告 · 北京时间",
    build: "19.1.0.5995286",
    source: {"name":"设计师公告","url":"https://x.com/TheTruexy/status/2123482553810113002"},
    highlights: [
      "加强：四古典增伤 18%→20%、烬小提琴加伤，锤石少攒 25 秒沉醉；德莱文与霞小涨。",
      "削弱：高能流行、天才、高星 K/DA 与玛尔扎哈削弱，三星芬妮巨星高音由 135 降至 100。",
      "解锁：风女需霞在场累计吃 25 金利息解锁。",
    ],
    observation: "次日预判：物理装开局，莎弥拉能带无尽攒沉醉就走四古典烬，4-2 上八找烬、锤石。德莱文、布隆来得多，七级一起追三。",
    groups: {
      "弈子": [
        {
          name: "烬",
          unit: "jhin",
          guides: ["sample-block-0051"],
          values: [
            ["小提琴攻击力系数（1／2 星）","25%／38%","27%／41%"],
          ],
        },
        {
          name: "德莱文",
          unit: "draven",
          aliases: ["德子"],
          guides: ["sample-block-0407"],
          values: [
            ["三星飞斧攻击力系数","340%","370%"],
            ["三星漩涡攻击力系数","250%","275%"],
          ],
        },
        {
          name: "萨勒芬妮",
          unit: "seraphine",
          aliases: ["芬妮"],
          guides: ["sample-block-0420","sample-block-0367"],
          values: [
            ["三星主技能伤害","1280","1240"],
            ["三星超级巨星高音伤害","135","100"],
          ],
        },
        {
          name: "玛尔扎哈",
          unit: "malzahar",
          aliases: ["蚂蚱"],
          guides: ["sample-block-0229"],
          values: [
            ["主目标伤害（1／2／3 星）","355／530／850","325／485／815"],
          ],
        },
        {
          name: "霞",
          unit: "xayah",
          guides: ["sample-block-0214"],
          values: [
            ["每根羽毛攻击力系数（1／2 星）","20%／30%","22%／33%"],
          ],
        },
        {
          name: "薇恩",
          unit: "vayne",
          aliases: ["VN","维恩"],
          guides: ["sample-block-0407"],
          values: [
            ["强化普攻攻击力系数（1／2 星）","175%／265%","165%／250%"],
            ["附带目标最大生命值伤害（1／2 星）","2%／3% 物理","1.5%／2.5% 真实"],
          ],
        },
        {
          name: "莎弥拉",
          unit: "samira",
          aliases: ["莎米拉","沙弥拉"],
          guides: ["sample-block-0051"],
          values: [
            ["三星攻击力系数","80%","86%"],
            ["法力值","0／60","0／55"],
          ],
        },
        {
          name: "艾希",
          unit: "ashe",
          aliases: ["寒冰"],
          guides: ["sample-block-0327","sample-block-0171"],
          values: [
            ["三星技能攻击力系数","75%","80%"],
          ],
        },
        {
          name: "伊泽瑞尔",
          unit: "ezreal",
          aliases: ["EZ"],
          guides: ["sample-block-0258"],
          values: [
            ["三星技能攻击力系数","430%","475%"],
          ],
        },
        {
          name: "阿木木",
          unit: "amumu",
          aliases: ["木木"],
          values: [
            ["两星技能治疗","625","575"],
          ],
        },
        {
          name: "赛娜",
          unit: "senna",
          values: [
            ["两星技能攻击力系数","210%","240%"],
          ],
        },
        {
          name: "辛德拉",
          unit: "syndra",
          aliases: ["球女"],
          guides: ["sample-block-0122"],
          values: [
            ["两星主目标伤害","450","495"],
          ],
        },
        {
          name: "提伯斯",
          unit: "tibbers",
          aliases: ["安妮熊"],
          guides: ["sample-block-0307","sample-block-0466"],
          values: [
            ["两星护盾","600","650"],
          ],
        },
        {
          name: "洛克",
          unit: "locke",
          values: [
            ["每枚钉子的额外伤害","10%","15%"],
            ["两星位移伤害","225","205"],
          ],
        },
        {
          name: "希瓦娜",
          unit: "shyvana",
          aliases: ["龙女"],
          guides: ["sample-block-0307"],
          values: [
            ["两星技能伤害","225","150"],
          ],
        },
        {
          name: "悠米",
          unit: "yuumi",
          aliases: ["猫咪"],
          guides: ["sample-block-0407"],
          values: [
            ["攻速","0.75","0.8"],
            ["两星技能伤害","265","280"],
          ],
        },
        {
          name: "厄运小姐",
          unit: "miss-fortune",
          aliases: ["女枪","MF"],
          guides: ["sample-block-0051"],
          values: [
            ["技能攻击力系数（1／2 星）","130%／200%","140%／210%"],
          ],
        },
        {
          name: "奈德丽",
          unit: "nidalee",
          aliases: ["豹女"],
          values: [
            ["两星豹形态伤害","200","185"],
            ["两星人形态伤害","570","540"],
          ],
        },
        {
          name: "努努和威朗普",
          unit: "nunu-willump",
          aliases: ["努努"],
          values: [
            ["迪斯科每秒治疗","1%","0.8%"],
          ],
        },
        {
          name: "派克",
          unit: "pyke",
          values: [
            ["主动技能攻击力系数（1／2 星）","300%／470%","320%／515%"],
            ["被动施法中目标死亡","主伤害可改向","主伤害不再改向"],
          ],
        },
        {
          name: "芮尔",
          unit: "rell",
          aliases: ["瑞尔"],
          values: [
            ["骑乘范围分摊伤害倍数","1.5 倍","1.8 倍"],
            ["节拍大师普攻双抗系数（1／2 星）","50%／70%","70%／105%"],
          ],
        },
        {
          name: "塔莉垭",
          unit: "taliyah",
          aliases: ["岩雀"],
          values: [
            ["小技能伤害（1／2 星）","185／280","200／300"],
          ],
        },
        {
          name: "弗拉基米尔",
          unit: "vladimir",
          aliases: ["吸血鬼"],
          guides: ["sample-block-0051"],
          values: [
            ["小技能伤害（1／2 星）","100／150","120／180"],
          ],
        },
      ],
      "羁绊": [
        {
          name: "古典乐",
          aliases: ["古典","Classical"],
          guides: ["sample-block-0051"],
          values: [
            ["4 古典增伤","18%","20%"],
            ["6 古典增伤","33%","35%"],
          ],
        },
        {
          name: "高能流行",
          aliases: ["Hyperpop","超流行"],
          guides: ["sample-block-0420"],
          values: [
            ["3／4／5 档生命值","200／300／500","175／250／400"],
          ],
        },
        {
          name: "天才",
          aliases: ["Prodigy"],
          guides: ["sample-block-0229"],
          values: [
            ["4／5 天才回蓝","6／7","5／6"],
            ["5 天才治疗","12%","10%"],
          ],
        },
        {
          name: "K/DA",
          aliases: ["KDA"],
          guides: ["sample-block-0367","sample-block-0464","sample-block-0020"],
          values: [
            ["13 星全体眩晕","1.25 秒","1 秒"],
            ["15 星最大生命值灼烧","16%","12%"],
          ],
        },
        {
          name: "保镖",
          aliases: ["护卫","Bodyguard"],
          guides: ["sample-block-0122","sample-block-0020"],
          values: [
            ["6 保镖双抗","115","105"],
          ],
        },
        {
          name: "海滩流行",
          aliases: ["海洋","Beach Pop"],
          guides: ["sample-block-0251","sample-block-0327","sample-block-0171"],
          values: [
            ["攻速加成","20%／35%","25%／40%"],
          ],
        },
        {
          name: "主唱",
          aliases: ["Juggernaut"],
          guides: ["sample-block-0281"],
          values: [
            ["6 主唱减伤范围","35%–45%","35%–48%"],
          ],
        },
        {
          name: "真实伤害",
          aliases: ["True Damage","真伤"],
          values: [
            ["A 面每次获胜获得珠光贵气","10／18","15／20"],
          ],
        },
        {
          name: "心之钢",
          aliases: ["Heartsteel"],
          guides: ["sample-block-0214"],
          values: [
            ["棱彩任务 · 物理／魔法伤害","30 万／20 万","25 万／12 万"],
            ["棱彩任务 · 承伤／治疗","30 万／4 万","17.5 万／3.5 万"],
          ],
        },
      ],
      "解锁": [
        {
          name: "锤石",
          unit: "thresh",
          aliases: ["迷醉","古典"],
          guides: ["sample-block-0051"],
          values: [
            ["古典乐累计沉醉敌人","300 秒","275 秒"],
          ],
        },
        {
          name: "迦娜",
          unit: "janna",
          aliases: ["风女","国风"],
          guides: ["sample-block-0214"],
          values: [
            ["霞在场时累计利息","20 金币","25 金币"],
          ],
        },
        {
          name: "亚索",
          unit: "yasuo",
          aliases: ["真实伤害","裁决战士"],
          values: [
            ["真实伤害或裁决战士的独特星级总数","7 星","6 星"],
          ],
        },
        {
          name: "阿卡丽 · 真实伤害",
          unit: "akali-true-damage",
          aliases: ["真伤阿卡丽"],
          values: [
            ["未解锁 K/DA 形态时，累计珠光贵气","375","350"],
          ],
        },
      ],
      "海克斯": [
        {
          name: "我又蹦又唱",
          unit: "lillia",
          aliases: ["毒舞莉莉娅","Dancin' n' Prancin'"],
          guides: ["sample-block-0020"],
          values: [
            ["三星每层梦尘伤害","550","480"],
          ],
        },
        {
          name: "齿痕",
          unit: "elise",
          aliases: ["咬痕","蜘蛛","Bite Marks"],
          guides: ["sample-block-0273"],
          values: [
            ["三星技能伤害","550","600"],
          ],
        },
        {
          name: "救生员值班中",
          unit: "renekton",
          aliases: ["鳄鱼","Lifeguard on Duty"],
          guides: ["sample-block-0171"],
          values: [
            ["晒太阳获得攻击力","10%","12%"],
            ["三星拍击伤害","115","135"],
          ],
        },
        {
          name: "狂斧渐强音",
          unit: "olaf",
          aliases: ["远程奥拉夫","Axe Crescendo"],
          guides: ["sample-block-0281"],
          values: [
            ["基础飞斧攻击次数","2 次","3 次"],
            ["三星每斧攻击力系数","360%","335%"],
          ],
        },
        {
          name: "爆梗重拳",
          unit: "sett",
          aliases: ["飞拳瑟提","Punch Line"],
          guides: ["sample-block-0258"],
          values: [
            ["三星技能／击退攻击力系数","625%／205%","695%／240%"],
          ],
        },
        {
          name: "举高点，提伯斯！我看不到舞台",
          unit: "annie",
          aliases: ["骑熊安妮"],
          guides: ["sample-block-0466"],
          values: [
            ["三星安妮技能伤害","410","375"],
          ],
        },
        {
          name: "装备百宝袋",
          aliases: ["Item Grab Bag"],
          values: [
            ["出现回合","可在 3-2 或 4-2 出现","从 3-2 和 4-2 移除"],
          ],
        },
        {
          name: "生涯规划",
          aliases: ["Management Track"],
          values: [
            ["兑现门槛","30 金","40 金"],
          ],
        },
        {
          name: "基克的先驱",
          aliases: ["Zeke's Herald"],
          values: [
            ["出现回合","可在 2-1 出现","2-1 移除"],
            ["攻速加成","30%","33%"],
          ],
        },
        {
          name: "兰顿之兆",
          aliases: ["Randuin's Omen"],
          values: [
            ["出现回合","可在 2-1 出现","2-1 移除"],
            ["双抗","30","33"],
          ],
        },
      ],
      "装备": [
        {
          name: "死亡之刃",
          aliases: ["杀人剑","Deathblade"],
          values: [
            ["攻击力","55%","60%"],
          ],
        },
        {
          name: "灭世者的死亡之帽",
          aliases: ["帽子","大帽","Rabadon"],
          values: [
            ["法术强度","55","60"],
          ],
        },
      ],
      "修复": [
        {
          name: "战斗中的装备解锁",
          aliases: ["金克丝","艾希","莎弥拉","厄斐琉斯"],
          guides: ["sample-block-0307","sample-block-0051","sample-block-0327"],
          values: [
            ["友军阵亡后合成装备","可能漏记解锁","可正常触发"],
          ],
        },
      ],
    },
  },
  {
    id: "pbe-5986652",
    edition: "s19-pbe",
    title: "PBE 开服构建",
    date: "2026-11-19",
    dateLabel: "快照 · 北京时间",
    build: "19.1.0.5986652",
    source: { name: "Riot PBE 构建记录", url: "https://sieve.services.riotcdn.net/api/v1/products/teamfighttactics/version-sets/pbe-global", rolling: true },
    highlights: ["对照 5973071 与 5986652 两版实装数据，三星炸弹、芬妮和蚂蚱的技能系数下调。"],
    groups: {
      "弈子": [
        {
          name: "吉格斯",
          unit: "ziggs",
          aliases: ["炸弹人","炸弹"],
          guides: ["sample-block-0420"],
          values: [
            ["三星首段技能系数","405","355"],
          ],
        },
        {
          name: "萨勒芬妮",
          unit: "seraphine",
          aliases: ["芬妮"],
          guides: ["sample-block-0420","sample-block-0367"],
          values: [
            ["三星主技能系数","1350","1280"],
          ],
        },
        {
          name: "可酷伯",
          unit: "kobuko",
          aliases: ["可酷博","熊"],
          guides: ["sample-block-0420"],
          values: [
            ["每点热力的生命值系数","1","0.85"],
          ],
        },
        {
          name: "提莫",
          unit: "teemo",
          guides: ["sample-block-0420"],
          values: [
            ["两星病毒伤害系数","165","135"],
          ],
        },
        {
          name: "玛尔扎哈",
          unit: "malzahar",
          aliases: ["蚂蚱"],
          guides: ["sample-block-0229"],
          values: [
            ["三星技能系数","960","850"],
          ],
        },
        {
          name: "拉克丝",
          unit: "lux",
          guides: ["sample-block-0229"],
          values: [
            ["三星主目标伤害系数","800","675"],
          ],
        },
        {
          name: "烈娜塔·戈拉斯克",
          unit: "renata-glasc",
          aliases: ["烈娜塔","列娜塔"],
          guides: ["sample-block-0122"],
          values: [
            ["低星目标沉醉时间","6 秒","9 秒"],
            ["同星目标沉醉时间","6 秒","3 秒"],
          ],
        },
      ],
    },
  },
];

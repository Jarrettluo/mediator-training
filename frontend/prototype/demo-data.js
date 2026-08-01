// ===========================================
// 演示数据 - 剧本列表、对话、训练历史
// 模拟后端: GET /cases, GET /sessions
// ===========================================

const DEMO_CASES = [
  {
    case_id: 'case_art_closure',
    title: '艺术培训机构闭馆退费纠纷',
    summary: '王女士在小画家艺术机构购买58节绘画课(13,590元),仅上4节课机构闭馆,要求退还剩余12,652元。涉及预付费退费、一人公司股东连带责任、格式条款效力。',
    difficulty: 'intermediate',
    difficulty_label: '中级',
    estimated_minutes: 20,
    tags: ['预付费', '教育培训', '一人公司'],
    npc_names: ['王女士', '培训机构负责人']
  },
  {
    case_id: 'case_home_decor',
    title: '家庭装修质量纠纷',
    summary: '业主与装修公司因墙面开裂、甲醛超标产生争议,要求返工或赔偿。涉及装修合同履行标准、举证责任、质量保证金。',
    difficulty: 'beginner',
    difficulty_label: '初级',
    estimated_minutes: 15,
    tags: ['装修', '质量争议', '合同履行'],
    npc_names: ['业主张先生', '装修公司经理'],
    locked: true  // 演示用,表示尚未开放
  },
  {
    case_id: 'case_car_repair',
    title: '汽车维修过度维修纠纷',
    summary: '消费者车辆送修后,4S店未经同意扩大维修范围,消费者拒绝支付超额部分。涉及维修合同变更告知义务、消费者知情权。',
    difficulty: 'advanced',
    difficulty_label: '高级',
    estimated_minutes: 25,
    tags: ['汽车', '维修合同', '知情权'],
    npc_names: ['车主李先生', '4S店服务总监'],
    locked: true
  }
];

const DEMO_HISTORY = [
  {
    session_id: 'sess_2026_07_30_001',
    case_id: 'case_art_closure',
    case_title: '艺术培训机构闭馆退费纠纷',
    started_at: '2026-07-30 14:23',
    duration_seconds: 1280,
    duration_label: '21分钟',
    rounds_completed: 8,
    rounds_total: 8,
    status: 'completed',
    status_label: '已完成',
    final_outcome: '达成调解协议: 退还12,000元,爱画公司承担连带责任'
  },
  {
    session_id: 'sess_2026_07_28_002',
    case_id: 'case_art_closure',
    case_title: '艺术培训机构闭馆退费纠纷',
    started_at: '2026-07-28 10:15',
    duration_seconds: 645,
    duration_label: '11分钟',
    rounds_completed: 3,
    rounds_total: 8,
    status: 'paused',
    status_label: '已暂停',
    final_outcome: null
  },
  {
    session_id: 'sess_2026_07_25_003',
    case_id: 'case_art_closure',
    case_title: '艺术培训机构闭馆退费纠纷',
    started_at: '2026-07-25 16:42',
    duration_seconds: 1620,
    duration_label: '27分钟',
    rounds_completed: 8,
    rounds_total: 8,
    status: 'completed',
    status_label: '已完成',
    final_outcome: '未达成调解,建议走诉讼程序'
  }
];

// 当前剧本对话数据 (从原 demo-data.js 合并)
const DEMO_CASE_DETAIL = {
  case_id: 'case_art_closure',
  rounds: [
    {
      id: 1,
      title: '开场导入与案情事实核查',
      transcript: [
        {
          role: 'instruction',
          round: 1,
          text: '调解员点击 [下一回合 →] 可推进到下一回合'
        },
        {
          role: 'mediator',
          round: 1,
          text: '各位好,我是本次调解的调解员。今天在这里进行的是王女士与"小画家"艺术培训机构、爱画公司之间的预付费退费纠纷调解。本次调解依据《消费者权益保护法》《民法典》及相关法律法规,依法依规进行。'
        },
        {
          role: 'instruction',
          round: 1,
          text: '[调解员指令] 请消费者王女士,简要陈述你的诉求和事实经过。'
        },
        {
          role: 'consumer',
          round: 1,
          text: '调解员好。2025年我在"小画家"艺术机构给孩子报了58节绘画课,当时正好赶上"早鸟价"优惠活动,我一次性支付了13,590元。双方签了服务协议。结果孩子只上了4节课,机构就贴了闭馆通知,直接关门了。我还有54节课没上,对应的费用大约是12,652元。'
        },
        {
          role: 'instruction',
          round: 1,
          text: '[调解员指令] 请经营者对消费者陈述的事实进行确认或补充。'
        },
        {
          role: 'operator',
          round: 1,
          text: '调解员好。王女士说的基本事实我们是认可的,确实在她报名后上了4节课,后来因为经营困难我们关闭了门店。关于退费的问题,我们并非不愿意退,而是确实有困难。'
        }
      ]
    },
    {
      id: 2,
      title: '法律关系梳理与权利义务确认',
      transcript: [
        {
          role: 'mediator',
          round: 2,
          text: '在进入具体协商之前,我需要向双方明确相关法律规定。第一,关于合同解除权。《民法典》第五百六十三条规定,当事人一方迟延履行债务或者有其他违约行为致使不能实现合同目的的,当事人可以解除合同。'
        },
        {
          role: 'instruction',
          round: 2,
          text: '[调解员指令] 请经营者回应,机构闭馆停业是否导致合同目的无法实现?'
        },
        {
          role: 'operator',
          round: 2,
          text: '我们承认闭馆后确实无法继续提供培训服务,合同确实无法继续履行。但我想说明的是,闭馆不是我们故意的,是经营实在撑不下去了,租金上涨、生源减少,这些都是客观原因。'
        },
        {
          role: 'evaluator',
          round: 2,
          text: '⚠ 提示: 调解员,此时应追问经营者"无论闭馆原因如何,客观结果是合同无法履行,消费者依法有权解除合同"再继续下一议题。'
        }
      ]
    },
    {
      id: 3,
      title: '退费金额争议与证据质证',
      transcript: [
        {
          role: 'instruction',
          round: 3,
          text: '[调解员指令] 请经营者对消费者提出的退费金额12,652.76元发表意见。'
        },
        {
          role: 'operator',
          round: 3,
          text: '关于退费金额,我们有两点异议。第一,王女士享受的是"早鸟价"优惠,58节课原价应该是更高的。第二,机构在运营过程中已经产生了场地、师资等固定成本投入,即使后续课程没有上,这些成本已经发生了。按照我们的计算,可以退还的金额大约是8,000到9,000元。'
        },
        {
          role: 'instruction',
          round: 3,
          text: '[调解员指令] 请消费者对经营者的退费计算方式发表意见。'
        },
        {
          role: 'consumer',
          round: 3,
          text: '这个说法我不能接受。"早鸟价"是你们的促销手段,我付的钱就是13,590元,58节课,每节课234.31元,这个计算很清楚。场地和师资是你们经营的成本,不是我的成本。我消费者交了钱没上到课,凭什么替你们承担经营成本?'
        }
      ]
    }
  ],
  evaluator_hints: [
    { round: 1, severity: 'info', message: '当前回合: 双方应完成基本事实陈述与确认。' },
    { round: 2, severity: 'warn', message: '释明民法典563条后,应明确询问经营者是否认可合同解除权。' },
    { round: 3, severity: 'info', message: '退费金额争议阶段,可援引《消费者权益保护法》第53条。' },
    { round: 4, severity: 'warn', message: '单独沟通时,应先坦诚告知诉讼执行风险,再询问底线。' }
  ]
};

// 历史详情 (模拟一条记录的完整 transcript)
const DEMO_HISTORY_DETAIL = {
  session_id: 'sess_2026_07_30_001',
  case_id: 'case_art_closure',
  case_title: '艺术培训机构闭馆退费纠纷',
  started_at: '2026-07-30 14:23',
  ended_at: '2026-07-30 14:44',
  duration_label: '21分钟',
  rounds_completed: 8,
  rounds_total: 8,
  status: 'completed',
  status_label: '已完成',
  final_outcome: '达成调解协议: 退还12,000元,爱画公司承担连带责任',
  transcript: [
    { role: 'mediator', round: 1, text: '各位好,我是本次调解的调解员...' },
    { role: 'consumer', round: 1, text: '调解员好。我在"小画家"艺术机构给孩子报了58节绘画课...' },
    { role: 'operator', round: 1, text: '王女士说的基本事实我们是认可的...' },
    { role: 'mediator', round: 8, text: '本次调解达成一致。请双方在调解协议书上签字。' },
    { role: 'consumer', round: 8, text: '我确认。' },
    { role: 'operator', round: 8, text: '我确认。一周内退款12,000元,爱画公司承担连带责任。' }
  ]
};
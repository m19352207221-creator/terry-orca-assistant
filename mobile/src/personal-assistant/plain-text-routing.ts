import {
  isPersonalOrPersonaBot,
  type PlainTextQaBot
} from '../../../src/shared/rpc-contract/speech/plain-text-qa'

type CompetencyFacet = {
  facetName: string
  task: RegExp
  role: RegExp
}

const COMPETENCY_FACETS: readonly CompetencyFacet[] = [
  {
    facetName: '界面与交互文案',
    task: /(界面|页面|进度页|交互|按钮|状态文案|短文案|文案|排版|视觉|图标|样式|提示语|\bui\b|\bux\b)/iu,
    role: /(\bui\b|\bux\b|页面设计|界面设计|交互|视觉|设计|文案|图标|排版)/iu
  },
  {
    facetName: '验收与独立审查',
    task: /(验收|测试用例|验收用例|用例|独审|审查|核验|核对|检查清单|可观察)/iu,
    role: /(验收|独审|只读独审|测试|质检|审查|评审|\bqa\b)/iu
  },
  {
    facetName: '功能实现与故障排查',
    task: /(实现|代码|接口|算法|数据结构|数据库|事务|脚本|后端|前端组件|\bbug\b|故障排查)/iu,
    role: /(实现|开发|研发|功能|工程|事务|故障|运行验证|实测)/iu
  },
  {
    facetName: '安卓手机自动化',
    task: /(安卓|android|手机自动化|自动化脚本|\badb\b|免\s*root|开发者选项|自动点击|真机自动化|设备控制)/iu,
    role: /(安卓|手机自动化|免\s*root|开发者选项|设备状态)/iu
  },
  {
    facetName: '产品策略与经营复盘',
    task: /(产品定位|商业模式|定价|经营复盘|项目选择|增长策略|路线图)/iu,
    role: /(经营复盘|项目选择|一人公司|产品策略|商业|\bceo\b)/iu
  },
  {
    facetName: '文档写作与翻译',
    task: /(文档|说明书|公告|博客|文章|教程|润色|翻译)/iu,
    role: /(文档|写作|编辑|文案|内容创作|翻译)/iu
  }
]

const DELEGATION_CLAUSE = /(?:交给|交由|转交|委派给|交(?!付)|不负责|不参与|不做)/u

const GENERIC_TERMS = new Set([
  '手机',
  '应用',
  '任务',
  '交付',
  '系统',
  '方案',
  '工具',
  '默认',
  '模型',
  '优先',
  '负责',
  '使用',
  '问题',
  '方法',
  '内容',
  '结果',
  '处理',
  '独立',
  '通用',
  '避免',
  '重复',
  '状态',
  '按钮',
  '工作',
  '当前',
  '产品',
  '已有',
  '直接',
  '回报',
  '用户',
  '验证',
  '正式',
  '提供',
  '原则',
  '模式',
  '自动',
  '统一',
  '普通',
  '文本',
  '汇总',
  '给我',
  'bot'
])

export function plainTextBotExclusion(bot: PlainTextQaBot): string | null {
  if (bot.paused) {
    return '已暂停'
  }
  if (bot.self) {
    return '不能派给当前自身会话'
  }
  if (!bot.hasHome) {
    return '未启用常规 Home 会话'
  }
  if (!bot.ownerOnly) {
    return '含共享或外部成员，不纳入普通文本委托'
  }
  if (isPersonalOrPersonaBot(bot)) {
    return '个人、分身、生活或私人决策角色不纳入普通文本委托'
  }
  if (!bot.specialty?.trim()) {
    return '缺少职责说明，无法自动匹配'
  }
  return null
}

function ownSpecialtyClauses(specialty: string): string {
  return specialty
    .split(/[。；;，,]/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !DELEGATION_CLAUSE.test(part))
    .join('，')
}

function domainTerms(text: string): string[] {
  const ascii = (text.toLowerCase().match(/[a-z0-9]{2,}/g) ?? []).filter(
    (term) => !GENERIC_TERMS.has(term)
  )
  const hanRuns = text.match(/[\p{Script=Han}]{2,}/gu) ?? []
  const bigrams: string[] = []
  for (const run of hanRuns) {
    const chars = Array.from(run)
    for (let index = 0; index < chars.length - 1; index += 1) {
      const gram = `${chars[index]}${chars[index + 1]}`
      if (!GENERIC_TERMS.has(gram)) {
        bigrams.push(gram)
      }
    }
  }
  return [...new Set([...ascii, ...bigrams])]
}

export function scorePlainTextCandidate(clause: string, bot: PlainTextQaBot) {
  const ownSpecialty = ownSpecialtyClauses(bot.specialty ?? '')
  const matchedLabels: string[] = []
  let score = 0
  for (const facet of COMPETENCY_FACETS) {
    if (!facet.task.test(clause)) {
      continue
    }
    const nameMatch = facet.role.test(bot.botName)
    const specialtyMatch = facet.role.test(ownSpecialty)
    if (nameMatch) {
      score += 35
    }
    if (specialtyMatch) {
      score += 25
    }
    if (nameMatch || specialtyMatch) {
      matchedLabels.push(facet.facetName)
    }
  }
  const haystack = `${bot.botName} ${ownSpecialty}`.toLowerCase()
  const matchedTerms = domainTerms(clause).filter((term) => haystack.includes(term))
  score += Math.min(24, matchedTerms.length * 6)
  const matched = [...new Set([...matchedLabels, ...matchedTerms.slice(0, 3)])]
  return {
    bot,
    score,
    matched,
    reason: matched.length ? `职责匹配 ${matched.join('、')}` : ''
  }
}

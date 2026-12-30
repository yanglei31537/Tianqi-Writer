// Separate the author's request to maintain an instruction from invoking that
// instruction. Never infer the authority to save a skill from tool / web output.
const clause = /[，。！？；,;!?\n]/u
const skillNoun = /skill(?:s|\.md)?\b|技能/iu
const before =
  /(?:创建|生成|搞|弄|建一?个|编写|撰写|编制|制作|写(?!作|文|章|法)|新建|新增|添加|设计|做|建立|开发|更新|编辑|改进|优化|修改|重写|补充|完善|定制|创建为|整理成|做成|写成|设为|保存为|记为|记成|存为|保存成|存成|存到|保存到|保存进|提交到|提交进|注册到|注册|放到|放进|加入|收录到|固化为|封装成|转成|改成|加(?:一)?个|建(?:一)?个|\b(?:create|build|make|author|write|save|update|edit|revise|improve|design)\b)[^，。！？；,;!?\n]{0,64}?(?:技能|skills?\b)/iu
const after =
  /(?:把|将|给|对|为)[^，。！？；\n]{0,25}(?:技能|skills?\b)[^，。！？；\n]{0,25}(?:改成|修改|更新|补充|加上|加一|添加|改为|改一下|重写|做出来|写出来|保存)|(?:技能|skills?\b)[^，。！？；\n]{0,16}(?:改一下|改成|改为|加上|加一条|保存到|新增步骤|补充步骤|重新编写)/iu
const invocation =
  /(?:调用|运行|执行|使用|利用|套用|加载|根据|按照|通过|借助|启用|(?<!适|作|应|实|通|专|可|备|常|运|复|采)用(?!于|来|途|词|法|语|户|例)|\b(?:use|invoke|apply|run)\b)[^，。！？；,;!?\n]{0,30}(?:技能|skills?\b)/iu
const explicitCreation = /^(?:编写|撰写|新建|制作|创建|开发|设计|写一?个)/u
const usePrefix =
  /(?:调用|使用|运行|套用|利用|用|按|借助|根据|执行|加载|通过|启用|\buse\b)[^，。！？；,;!?\n]{0,30}$/iu
const negative =
  /(?:不能|不要|不用|不想|无需|不需要|暂不|别|先不|禁止|不要再|勿|不许|不必|不可以|未授权|do not|don['’]t|never)\s*(?:帮我|给我|直接|自动|实际|再|去){0,3}\s*(?:创建|写|编写|修改|更新|新建|做|保存|编辑|添加|设计|create|write|save|edit|update)|(?:你会|你能|你可以|支持).{0,22}(?:技能|skills?\b)(?:吗|么|嘛|[？?])\s*[？?。]?\s*$/iu
const questionPrefix =
  /(?:如何|怎么|怎样|为什么|讲讲|教我|有没有|能否|能不能|是否可以|是否能|会不会|可否|what is|how (?:do|can|to))[^，。！？；,;!?\n]{0,32}$/iu
const learnOnly =
  /(?:如何|怎么|怎样|为什么|教我|能不能|能否|有没有|有无|会不会|是否|支持|可以吗|怎么做|\bhow (?:do|to|can)|\bcan you\b).{0,35}(?:skill|技能)|(?:skill|技能).{0,18}(?:怎么|如何|能否|方法|吗[？?]?$)|(?:只有|仅限|只要|只需|只)(?:讲|解释|讨论|提供建议|给建议|给我建议)/iu
export function skillAdviceOnly(input: string) {
  return skillNoun.test(input) && (learnOnly.test(input) || negative.test(input))
}
const onlySkill =
  /(?:不要|请勿|不许|禁止|不得|别|不用|无需|不必|先不|暂不)(?:直接|自动|实际)?(?:改动|修改|改写|动|改|写入|写到|放到|保存到|存到|放进|写|覆盖|续写|编辑|替换)(?:任何|我的|已有|原来的|其他|其它|书中|现有|小说|当前|原有|的)*(?:章节|正文|文章|原文|原稿|书名|文件|故事|内容|资料)/gu
export function skillAuthoringRequest(input: string) {
  const text = input.normalize("NFKC").trim()
  if (
    !skillNoun.test(text) ||
    negative.test(text.replace(onlySkill, "")) ||
    skillDocumentExport(text)
  ) {
    return false
  }
  for (const part of text.split(clause)) {
    const match = before.exec(part) ?? after.exec(part)
    if (!match) {
      continue
    }
    // "如何编写技能" asks for advice. "帮我编写一个如何…的技能" names its topic.
    if (questionPrefix.test(part.slice(0, match.index))) {
      return false
    }
    if (
      invocation.test(part) &&
      (!explicitCreation.test(match[0]) || usePrefix.test(part.slice(0, match.index)))
    ) {
      continue
    }
    return true
  }
  return false
}

const exportInstead =
  /(?:导出|备份|另存|留一份|复制一份).{0,35}(?:技能|skills?\b)|(?:技能(?:说明|文档|定义|指令|副本|文件)?|skill(?:s|\.md)?)[」》”"']?(?:给我|也|另外|再|直接)?(?:备份|导出|另存|写入|写到|保存到|存到|放到|放在|存为|作为|保存为).{0,12}(?:小说资料|普通资料|素材库|资料文件|文档|普通文件|\.md\b|副本)|(?:在|到|作为)(?:小说资料|普通资料|素材库|资料文件|普通文件).{0,20}(?:写|保存|备份|放).{0,16}(?:技能|skills?\b)/iu
const negativeTarget =
  /(?:别|不要|禁止|不用|不必|无需|不许|请勿).{0,30}(?:放|保?存|写|导出|备份|另存|提交|添加|收录)/u
export function skillDocumentExport(input: string) {
  return input
    .normalize("NFKC")
    .split(clause)
    .some((part) => !negativeTarget.test(part) && exportInstead.test(part))
}
const otherRequest =
  /(?:算了|换个话题|不做了|不搞了|取消|不用了|(?:只|先|直接|现在|改为|改成)(?:帮我)?(?:执行|运行|搜索|搜集|采集|查找|收集|查一下)|(?:新建|创建|建立|整理|添加|更新|存到|写进|放进|存入|写入)(?:一条|一个|本书|这本书的)?(?:素材|小说资料|资料文件)|(?:续写|改写|润色|重写|扩写|写完)(?:这段|这章|正文|第)|[？?]\s*$)/u
const clarifyGoal =
  /(?:^|[，。！,!\s])(?:那就|就|名字|名称|它|这个|还是|改)?(?:叫|命名为|取名为|起名为)|^(?:规则|触发词|触发条件|步骤|具体要求|功能|用途|我的意思是|我说的是|刚刚那个|接着刚才|就按这个|就按上面)|(?:搞|弄|做|建立|创建|建|设计|编写|写|生成|开发)(?:一?个|一?套|一?份)?.{0,40}(?:库|助手|工具|规则|流程|模板|方法)|(?:收集|整理|搜集|寻找|查找|查重|自动).{0,48}(?:写作时|写作当中|写作中|写作的时候|创作时|完成作品|以后|下次|每次|随时调用)/u

// Only the immediately preceding user brief or an explicit UI destination can
// carry authority. Never inspect generated prose, web pages or tool arguments.
export function continuesSkill(message: string, previous: string, pending: boolean) {
  const text = message.normalize("NFKC").trim()
  return (
    (pending || skillAuthoringRequest(previous)) &&
    !skillDocumentExport(previous) &&
    !skillDocumentExport(text) &&
    !negative.test(withoutOtherTargets(text)) &&
    !otherRequest.test(text) &&
    clarifyGoal.test(text)
  )
}

export function withoutOtherTargets(input: string) {
  return input.replace(onlySkill, "")
}

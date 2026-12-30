const CHAPTER_REFERENCE_PATTERN = /第\s*([零〇一二三四五六七八九十百千万两0-9]+)\s*章/u
const WRITING_ACTION_PATTERN =
  /写(?:一下|出|完|作)?|撰写|创作|生成|续写|接着写|继续写|重写|改写|修改|润色|优化/u
const READ_ONLY_ACTION_PATTERN = /分析|点评|评价|建议|审稿|检查|总结|解释|介绍|拆解/u
const ONLY_APPEND_PATTERN = /续写|接着写|继续写|追加|往下写/u
const APPEND_ACTION_PATTERN = /续写|接着写|继续写|补写|追加|往下写/u
const NO_WRITE =
  /(?:不要|不许|禁止|别|不用|无需|不必|不准|不得|先不|暂不|请勿|不能|不能够|不想让你|不需要)(?:直接|自动|实际|擅自|帮我|帮忙|再|去|做|对[^，。；\n]{0,12}进行|给我|进行){0,3}(?:写入|改动|修改|改写|动|改|保存|覆盖|落盘|续写|写|新建|创建|编辑|替换|提交|添加)|(?:仅|只)(?:需|要)?(?:读|看|分析|给建议|提供建议|讨论|检查|回答|在聊天中|展示)|\b(?:read[\s-]?only|do not (?:edit|write|save|modify)|don['’]t (?:edit|write|save|modify))\b/iu
const EXTRA_TASK =
  /(?:并|再|同时|顺便|然后|一起|另外|还要|以及|[，,。；]).{0,26}(?:记入|记录|收录|入库|改名|改书名|重命名|更新|新建|创建|添加|同步|保存|补充|补全|调整|排版|设为|加粗)/u
const EXCLUSIVE_APPEND =
  /(?:仅|只)(?:能|允许|需|要)?(?:往后|在末尾)?(?:续写|追加|接着写)|(?:别|不要|不许|禁止)(?:改动|修改|动|改)(?:其他|其它|别的)/u
const LEAVE_OTHER =
  /(?:别|不要|不许|禁止)(?:改动|修改|动|改)(?:其他|其它|别的)(?:内容|地方|部分|东西)?/gu
const NO_OVERWRITE_ONLY =
  /(?:不要|不得|禁止|不许|请勿|别)(?:直接)?覆盖(?:已有|现有)?(?:内容|原稿|正文|原文)?/gu
export function prohibitsProjectWrites(message: string) {
  const scope = protectScope(message)
  const request =
    scope === "append" ? message.replace(NO_OVERWRITE_ONLY, "").replace(LEAVE_OTHER, "") : message
  return NO_WRITE.test(request)
}
const ADVICE =
  /(?:写得|写的)(?:好|怎样|如何|怎么样|行不行)|(?:应该|能不能|可以|该|要|建议)?(?:怎么|怎样|如何)(?:才能|去|来|能|更好地)?(?:改|写|续|润色|优化|创作|生成)|(?:你觉得|你认为|是否值得|需不需要|要不要|有没有必要).{0,32}(?:修改|改写|写|润色)|(?:举例|示范|给我.{0,5}建议|聊聊|讨论一下|写作技巧|写作方法)/u
const PARTIAL =
  /(?:这|局部|指定|选中|开头|开篇|结尾|最后|首|尾|第[一二三四五六七八九十\d]+)(?:面|的|一|两|几|三|个|处|部分|自然){0,4}(?:句|行|段|节|处|字|台词|对话)|只(?:改|换|动)|把.{1,80}(?:替换为|改成|替换成|改为)/u
const OTHER_TARGET =
  /简介|介绍|梗概|角色卡|人物关系|人物小传|设定|人设|题材|标签|书名|章名|改名|重命名|素材|文库|排版|加粗|斜体|字体|字号|格式|对齐|高亮|章序|画布|记忆|人物(?:卡|表|库|档案)|世界观|(?:章|故事|卷|篇)节?大纲|细纲|设定卡|摘要|章节名|标题|备忘录|(?:新建|创建).{0,10}(?:文档|资料|文件)/u
const WHOLE = /整章|整篇|全文|全部重写|完整改写|从头重写/u
const MULTI =
  /第[零〇一二三四五六七八九十百千万两0-9]+章[\s\S]*第[零〇一二三四五六七八九十百千万两0-9]+章/u
const REFERENCE_ONLY =
  /(?:参考|参照|根据|按照|基于|阅读|读完|先读|看完|查看|接着第|从第|下一章|下一节|新章|新的一章|上一章|分别|各章|多章|全书)/u
const CHAPTER_EDIT =
  /(?:新建|创建|撰写|写|追加|往下写|改动|替换|修订|调整|润色|续写|重写|改写|修改|补写|接着写|继续写|扩写|优化|缩写)/u
export function singleChapterEdit(message: string) {
  if (REFERENCE_ONLY.test(message) || MULTI.test(message) || !CHAPTER_EDIT.test(message)) {
    return
  }
  return CHAPTER_REFERENCE_PATTERN.exec(message)?.[1]
}
const informationRequest =
  /查(?:看|阅|询|一下|找|出|读|下|证)|搜索|搜一下|检索|读一下|阅读|检查|核对|检验|统计|列(?:出|一下)|看(?:看|一下)|告诉我|解释|总结|分析|点评|梳理|哪(?:个|一|些|里|章|段)|多少|几次|是谁|谁(?:在|把|看|说|做|去)|什么|有没有|是否|[？?]\s*$|\b(?:find|search|check|explain|summarize|what|who|where|how many)\b/iu
// A reference step is often followed by an edit in the same sentence.
// Match the edit independently of the position of “检查” or “核对”.
const directedEdit =
  /只(?:改|换|动)|(?:把|将)[^，。！？\n]{1,64}(?:改|换|写得|写成|补|设为|调成|放到)|(?:写得|变得).{1,12}(?:些|一点)|完善|起草|建立|建(?:一|个|张|卡)|拟定|添加|填入|录入|订正|归档|入库|建库|采集|改名|重命名|排版|加粗|高亮|设为|标记为|调序|做成|补齐|建档|整理(?:为|一|.{0,16}卡)|更新到|照着.{0,15}写/u
const requestedAction =
  /(?:改(?:动|成|一下|为|写|到|掉|好|完|一|下|正)|修(?:订|正|改(?!记录|历史|时间|情况|了|过|的))|补(?:充|上|全|齐|写)|(?:增|续|重|扩|缩|撰|编|改)写|写(?!过|了|作|的|得|完了)|创(?:作|建)|新建|生成|给我加|加(?:入|上|到|个|一)|添加|新增|更新(?!记录|时间|日期|了|过)|替换|润色|调整|优化|保存|存入|记到|记下|放进|插入|追加|整理成|按.+执行|采用|落到|落实|接着往下|接下去)|\b(?:add|edit|replace|update|save|write|rewrite|append|create|fix|continue|insert)\b/iu
const reviewRequest =
  /先(?:把.{0,18})?(?:让|给)我(?:看|过目|确认|审)|先(?:出|给我?|发我|提供|生成|看).{0,8}(?:草稿|预览|候选|修改稿)|(?:等|待|经)(?:我|作者)(?:确认|同意|审核|批准|采用)|(?:确认|同意|审核|批准)后再(?:动|改|写|保|应|用)|\b(?:preview first|show me first|wait for (?:my )?approval)\b/iu
export function asksForReview(message: string) {
  return reviewRequest.test(message)
}
export function asksForAdvice(message: string) {
  return (
    ADVICE.test(message) ||
    (informationRequest.test(message) &&
      !requestedAction.test(message) &&
      !directedEdit.test(message))
  )
}
export function protectScope(message: string) {
  if (WHOLE.test(message)) {
    return
  }
  if (APPEND_ACTION_PATTERN.test(message)) {
    if (EXCLUSIVE_APPEND.test(message)) {
      return "append"
    }
    return ONLY_APPEND_PATTERN.test(message) && !EXTRA_TASK.test(message) ? "append" : "supplement"
  }
  if (PARTIAL.test(message)) {
    return "patch"
  }
}
export function allowPlainDraft(message: string) {
  if (
    ADVICE.test(message) ||
    MULTI.test(message) ||
    (OTHER_TARGET.test(message) && !PROSE_TARGET.test(message)) ||
    (REFERENCE_ONLY.test(message) && CHAPTER_REFERENCE_PATTERN.test(message))
  ) {
    return false
  }
  if (APPEND_ACTION_PATTERN.test(message)) {
    return true
  }
  if (PARTIAL.test(message) && !WHOLE.test(message)) {
    return false
  }
  return MUTATING_ACTION_PATTERN.test(message) || CHAPTER_REFERENCE_PATTERN.test(message)
}
const DRIVE_PATH_PATTERN = /^[A-Za-z]:/
const PROSE_TARGET = /(?:按|据|参照|参考).{0,16}(?:细纲|设定|摘要|素材).{0,12}写.{0,10}正文/u
const MUTATING_ACTION_PATTERN = /改写|修改|润色|优化|重写|续写/u

export interface ProjectAgentWriteIntent {
  mode: "append" | "overwrite"
  path: string
}

function normalizeActiveFilePath(value?: string): string | null {
  if (!value) {
    return null
  }
  const normalized = value.trim().replaceAll("\\", "/")
  if (
    normalized.length === 0 ||
    normalized.length > 240 ||
    normalized.startsWith("/") ||
    DRIVE_PATH_PATTERN.test(normalized) ||
    normalized.split("/").some((segment) => !segment || segment === "." || segment === "..")
  ) {
    return null
  }
  return normalized
}

/**
 * Detects requests whose expected result is a changed project file. This is
 * intentionally conservative: advice and analysis should remain in chat,
 * while explicit chapter writing and edits must be persisted automatically.
 */
export function inferProjectAgentWriteIntent(
  message: string,
  activeFilePath?: string
): ProjectAgentWriteIntent | null {
  const request = message.trim()
  if (
    prohibitsProjectWrites(request) ||
    ADVICE.test(request) ||
    MULTI.test(request) ||
    (OTHER_TARGET.test(request) && !PROSE_TARGET.test(request)) ||
    !(request && WRITING_ACTION_PATTERN.test(request))
  ) {
    return null
  }
  if (READ_ONLY_ACTION_PATTERN.test(request) && !MUTATING_ACTION_PATTERN.test(request)) {
    return null
  }

  const chapter = CHAPTER_REFERENCE_PATTERN.exec(request)
  const mode = APPEND_ACTION_PATTERN.test(request) ? "append" : "overwrite"
  if (chapter?.[1]) {
    return { mode, path: `章节内容/第${chapter[1]}章.md` }
  }

  const normalizedActivePath = normalizeActiveFilePath(activeFilePath)
  if (normalizedActivePath) {
    return { mode, path: normalizedActivePath }
  }
  return null
}

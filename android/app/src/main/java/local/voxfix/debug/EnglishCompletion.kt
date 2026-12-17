package local.voxfix.debug

/**
 * 英文候选补全的提交计划。
 *
 * 输入框里已经有一整段前缀时，最安全的做法是只补后缀（`hell` + `o`），
 * 不做「先删前缀再写整词」——宿主在删除后重建 InputConnection 时可能丢掉
 * 紧接着的 commitText，屏幕上就只剩空白。只有大小写真的变了才需要整词替换。
 */
internal object EnglishCompletion {
    private val prefixPattern = Regex("[A-Za-z]{1,60}")
    private val wordPattern = Regex("[A-Za-z][A-Za-z'-]{0,59}")

    data class Plan(val append: String = "", val replace: String = "")

    /** 返回 null 表示不处理（非法候选、与已输入内容完全相同）。 */
    fun plan(prefix: String, word: String): Plan? {
        if (!prefixPattern.matches(prefix) || !wordPattern.matches(word)) return null
        if (word == prefix) return null
        if (word.startsWith(prefix)) return Plan(append = word.substring(prefix.length))
        return Plan(replace = word)
    }
}

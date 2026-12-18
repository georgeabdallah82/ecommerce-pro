package com.yallahaul.admin.ui.content

// Pages and blog posts are stored as HTML (the website has a full editor). On the phone, text is written plain: a blank line
// starts a new paragraph. A body the website formatted (headings, links, images, lists…) is left for the website to edit.

private val SIMPLE_TAGS = Regex("</?(p|br)\\s*/?>", RegexOption.IGNORE_CASE)
private val ANY_TAG = Regex("<[^>]+>")

private fun escape(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")
private fun unescape(s: String) = s.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&")

object RichText {
    /** Plain text from the phone, as the HTML the store shows: paragraphs, and line breaks inside them. */
    fun toHtml(text: String): String = text.replace("\r\n", "\n").trim().split(Regex("\n\\s*\n"))
        .map { it.trim() }.filter { it.isNotEmpty() }
        .joinToString("") { p -> "<p>" + p.lines().joinToString("<br>") { escape(it.trim()) } + "</p>" }

    /** True when the body has only paragraphs and line breaks, so editing it as plain text loses nothing. */
    fun isPlain(html: String?): Boolean = html.isNullOrBlank() || ANY_TAG.findAll(html).all { SIMPLE_TAGS.matches(it.value) }

    /** The body as text: paragraphs become blank lines (for editing a plain body, or a preview of any body). */
    fun toText(html: String?): String {
        if (html.isNullOrBlank()) return ""
        val withBreaks = html.replace(Regex("<br\\s*/?>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("</p>\\s*", RegexOption.IGNORE_CASE), "\n\n")
            .replace(Regex("</(h[1-6]|li|div|blockquote)>", RegexOption.IGNORE_CASE), "\n")
        return unescape(withBreaks.replace(ANY_TAG, "")).lines().joinToString("\n") { it.trim() }.replace(Regex("\n{3,}"), "\n\n").trim()
    }
}

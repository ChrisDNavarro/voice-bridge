package io.github.chrisdnavarro.voicebridge

/**
 * Turns a Claude reply (often markdown written for a screen) into text that
 * sounds right read aloud, and splits it to fit the TTS engine's length limit.
 * The full original text stays on screen.
 */
object SpeechText {
    const val CODE_NOTE = "I put some code on screen."

    private val fencedCode = Regex("```[\\s\\S]*?(?:```|$)")
    private val indentedCode = Regex("(?m)(?:^(?: {4}|\\t).*\\n?){2,}")
    private val image = Regex("!\\[([^\\]]*)]\\([^)]*\\)")
    private val link = Regex("\\[([^\\]]+)]\\([^)]*\\)")
    private val url = Regex("https?://\\S+")
    private val inlineCode = Regex("`([^`\\n]*)`")
    private val heading = Regex("(?m)^\\s{0,3}#{1,6}\\s*")
    private val quote = Regex("(?m)^\\s*>\\s?")
    private val bullet = Regex("(?m)^\\s*(?:[-*+]|\\d+[.)])\\s+")
    private val tableRule = Regex("(?m)^\\s*\\|?\\s*:?-{3,}:?\\s*(?:\\|\\s*:?-{3,}:?\\s*)*\\|?\\s*$")
    private val hr = Regex("(?m)^\\s*(?:[-*_]\\s*){3,}$")
    private val strong = Regex("(\\*\\*|__|~~)(.+?)\\1")
    private val emphasis = Regex("(?<![\\w*])[*_](?=\\S)(.+?)(?<=\\S)[*_](?![\\w*])")
    private val path = Regex("(?:[A-Za-z]:)?[\\w.@-]*(?:[\\\\/][\\w.@-]+){2,}[\\\\/]?")
    private val repeatedNote = Regex("(?:\\s*" + Regex.escape(CODE_NOTE) + ")+")

    fun clean(markdown: String): String {
        var s = markdown.replace("\r\n", "\n")

        s = fencedCode.replace(s) { "\n$CODE_NOTE\n" }
        s = indentedCode.replace(s) { "\n$CODE_NOTE\n" }
        s = image.replace(s) { it.groupValues[1] }
        s = link.replace(s) { it.groupValues[1] }
        s = url.replace(s, "a link")
        s = inlineCode.replace(s) { it.groupValues[1] }

        s = tableRule.replace(s, "")
        s = hr.replace(s, "")
        s = heading.replace(s, "")
        s = quote.replace(s, "")
        s = bullet.replace(s, "")
        s = s.lines().joinToString("\n") { line ->
            if (line.contains('|')) line.trim().trim('|').split('|').joinToString(", ") { it.trim() } else line
        }

        s = strong.replace(s) { it.groupValues[2] }
        s = emphasis.replace(s) { it.groupValues[1] }

        // Long paths read terribly; keep just the file or folder name.
        s = path.replace(s) { m ->
            if (m.value.none(Char::isLetter)) m.value
            else m.value.trimEnd('/', '\\').split('/', '\\').last()
        }

        // Line breaks become sentence breaks so list items don't run together.
        s = s.lines().map { it.trim() }.filter { it.isNotEmpty() }.joinToString(" ") { line ->
            if (line.last() in ".!?:;,") line else "$line."
        }

        s = repeatedNote.replace(s) { " $CODE_NOTE" }
        s = s.replace(Regex("\\s+"), " ")
        s = s.replace(Regex("\\s+([.,!?;:])"), "$1")
        s = s.replace(Regex("([.!?])\\.(?!\\.)"), "$1")
        return s.trim()
    }

    /**
     * Splits [text] into pieces of at most [max] characters, at sentence
     * boundaries where possible, then at spaces, then anywhere.
     */
    fun chunks(text: String, max: Int = 3900): List<String> {
        require(max >= 20) { "max too small" }
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return emptyList()
        if (trimmed.length <= max) return listOf(trimmed)

        val pieces = mutableListOf<String>()
        for (sentence in trimmed.split(Regex("(?<=[.!?])\\s+"))) {
            if (sentence.length <= max) {
                pieces += sentence
                continue
            }
            var current = StringBuilder()
            for (word in sentence.split(' ')) {
                var w = word
                while (w.length > max) {
                    if (current.isNotEmpty()) {
                        pieces += current.toString(); current = StringBuilder()
                    }
                    pieces += w.substring(0, max); w = w.substring(max)
                }
                if (current.isNotEmpty() && current.length + 1 + w.length > max) {
                    pieces += current.toString(); current = StringBuilder()
                }
                if (current.isNotEmpty()) current.append(' ')
                current.append(w)
            }
            if (current.isNotEmpty()) pieces += current.toString()
        }

        val out = mutableListOf<String>()
        val buf = StringBuilder()
        for (p in pieces) {
            if (buf.isNotEmpty() && buf.length + 1 + p.length > max) {
                out += buf.toString(); buf.clear()
            }
            if (buf.isNotEmpty()) buf.append(' ')
            buf.append(p)
        }
        if (buf.isNotEmpty()) out += buf.toString()
        return out
    }
}

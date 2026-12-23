package studio.efface.facepass

/** A per-visit buffer. Only the current field's display string reaches a view. */
internal class MemberPad {
    enum class Layout { LETTERS, DIGITS, SYMBOLS, HANGUL }
    var layout = Layout.LETTERS
        private set
    var shifted = false
        private set
    var secret = false
        private set
    private var account = ""
    private var raw = ""
    private var value = ""
    val display get() = if (secret) "•".repeat(value.length) else value
    val ready get() = if (secret) value.length in 1..256 else AttendanceOptions.validLogin(value)

    fun advance(): Boolean {
        if (!ready || secret) return false
        account = value
        secret = true
        clear()
        return true
    }

    fun back(): Boolean {
        if (!secret) return false
        val id = account
        reset()
        value = id
        raw = id
        return true
    }

    fun consume(send: (String, String) -> Unit) {
        if (!secret || !ready) return
        val id = account
        val password = value
        reset()
        send(id, password)
    }

    private fun clear() {
        value = ""
        raw = ""
        shifted = false
        layout = Layout.LETTERS
    }

    fun reset() {
        clear()
        account = ""
        secret = false
    }

    val rows: List<List<String>> get() {
        if (layout == Layout.DIGITS) return listOf(keys("123"), keys("456"), keys("789"), listOf("ABC","0","⌫"))
        val controls = if (secret) listOf("123", if (layout == Layout.SYMBOLS) "ABC" else "#+=",
            if (layout == Layout.HANGUL) "ABC" else "한글", "공백", "!", "@", ".")
            else listOf("123", ".", "-", "_")
        val letters = when (layout) {
            Layout.LETTERS -> listOf("qwertyuiop", "asdfghjkl", "zxcvbnm").map {
                if (shifted) it.uppercase() else it
            }
            Layout.HANGUL -> listOf(if (shifted) "ㅃㅉㄸㄲㅆㅛㅕㅑㅒㅖ" else "ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ",
                "ㅁㄴㅇㄹㅎㅗㅓㅏㅣ", "ㅋㅌㅊㅍㅠㅜㅡ")
            Layout.SYMBOLS -> return listOf(keys("!@#$%^&*()"),keys("-_=+[]{}|\\"),
                keys(";:'\",.<>/?"),listOf("~","`","⌫"),controls)
            Layout.DIGITS -> error("digits already handled")
        }
        return listOf(keys("1234567890"),keys(letters[0]),keys(letters[1]),
            listOf("⇧") + keys(letters[2]) + "⌫",controls)
    }

    private fun keys(s: String) = s.map { it.toString() }

    fun press(key: String) {
        when (key) {
            "ABC" -> layout = Layout.LETTERS
            "123" -> layout = Layout.DIGITS
            "#+=" -> if (secret) layout = Layout.SYMBOLS
            "한글" -> if (secret) layout = Layout.HANGUL
            "⇧" -> { shifted = !shifted; return }
            "지우기" -> { raw = ""; value = "" }
            "⌫" -> { raw = raw.dropLast(1); value = compose(raw) }
            else -> {
                val c = if (key == "공백") " " else key
                if (c.length != 1 || (!secret && !AttendanceOptions.validLogin(c))) return
                val next = if (secret) compose(raw + c) else value + c
                if (next.length > (if (secret) 256 else 64)) return
                raw += c
                value = next
            }
        }
        shifted = false
    }

    companion object {
        private const val initial = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
        private const val vowels = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
        private const val finals = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"
        private val pairs = mapOf("ㅗㅏ" to 'ㅘ',"ㅗㅐ" to 'ㅙ',"ㅗㅣ" to 'ㅚ',"ㅜㅓ" to 'ㅝ',
            "ㅜㅔ" to 'ㅞ',"ㅜㅣ" to 'ㅟ',"ㅡㅣ" to 'ㅢ',"ㄱㅅ" to 'ㄳ',"ㄴㅈ" to 'ㄵ',
            "ㄴㅎ" to 'ㄶ',"ㄹㄱ" to 'ㄺ',"ㄹㅁ" to 'ㄻ',"ㄹㅂ" to 'ㄼ',"ㄹㅅ" to 'ㄽ',
            "ㄹㅌ" to 'ㄾ',"ㄹㅍ" to 'ㄿ',"ㄹㅎ" to 'ㅀ',"ㅂㅅ" to 'ㅄ')

        // Recompose from two-set keystrokes so backspace removes one keystroke
        // and a final consonant can move to the start of the next syllable.
        private fun compose(input: String) = buildString {
            var i = 0
            fun at(j: Int) = input.getOrNull(j) ?: '\u0000'
            while (i < input.length) {
                val head = initial.indexOf(input[i])
                var vowel = vowels.indexOf(at(i + 1))
                if (head < 0 || vowel < 0) { append(input[i++]); continue }
                i += 2
                val merged = pairs["${at(i-1)}${at(i)}"]
                if (merged != null && merged in vowels) { vowel = vowels.indexOf(merged); i++ }
                var tail = 0
                if (finals.indexOf(at(i)) > 0 && at(i + 1) !in vowels) {
                    tail = finals.indexOf(input[i++])
                    val cluster = pairs["${at(i-1)}${at(i)}"]
                    if (cluster != null && at(i+1) !in vowels) { tail = finals.indexOf(cluster); i++ }
                }
                append((0xAC00 + (head * 21 + vowel) * 28 + tail).toChar())
            }
        }
    }
}

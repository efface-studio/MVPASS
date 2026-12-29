package studio.efface.facepass

/** A per-visit buffer. Only the current field's display string reaches a view. */
internal class MemberPad(
    private val fieldType: String? = null, initial: String = "", korean: Boolean = true,
    private val kiosk: Boolean = false
) {
    private val numeric = fieldType in setOf("phone","secret","integer","number","eight_digits")
    private val full get() = secret || (fieldType != null && fieldType != "login")
    private val enteringAddress get() = kiosk && !secret && '.' !in value
    private var replacing = fieldType == "integer" && initial.isNotEmpty()
    private val limit get() = when (fieldType) {
        "phone" -> 11
        "secret" -> 12
        "eight_digits" -> 8
        "login" -> 64
        "password" -> 256
        "invite" -> 16384
        "long" -> 500
        null -> if (secret) 256 else if (kiosk) 96 else 64
        else -> 80
    }
    val response: String? get() = if (fieldType != null) value else null
    enum class Layout { LETTERS, DIGITS, SYMBOLS, HANGUL }
    var layout = when {
        numeric -> Layout.DIGITS
        fieldType != null && fieldType !in setOf("email", "invite", "login", "password") && korean -> Layout.HANGUL
        else -> Layout.LETTERS
    }
        private set
    var shifted = false
        private set
    var secret = false
        private set
    private var account = ""
    private var raw = initial
    private var value = initial
    val display get() = if (secret || fieldType in setOf("secret", "invite", "password")) "•".repeat(value.length) else value
    val ready get() = fieldType == null && when {
        secret -> value.length in (if (kiosk) 8 else 1)..256
        kiosk -> KioskAccount.validLogin(value)
        else -> AttendanceOptions.validLogin(value)
    }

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
        if (layout == Layout.DIGITS) {
            val last = if (fieldType == "number") listOf("-","0",".","⌫")
                else listOf(if (numeric) "지우기" else "ABC","0","⌫")
            return listOf(keys("123"),keys("456"),keys("789"),last)
        }
        val controls = if (full) listOf("123", if (layout == Layout.SYMBOLS) "ABC" else "#+=",
            if (layout == Layout.HANGUL) "ABC" else "한글", "공백", if (fieldType == "long") "↵" else "!", "@", ".")
            else if (enteringAddress) listOf("123", if (layout == Layout.HANGUL) "ABC" else "한글", ".", "-", "_")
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
        if (numeric && key != "⌫" && key != "지우기") {
            val digit = key.length == 1 && key[0] in '0'..'9'
            val decimal = fieldType == "number" && ((key == "-" && raw.isEmpty()) || (key == "." && '.' !in raw))
            if (!digit && !decimal) return
            if (replacing) { value = ""; raw = "" }
        }
        replacing = false
        when (key) {
            "ABC" -> layout = Layout.LETTERS
            "123" -> layout = Layout.DIGITS
            "#+=" -> if (full) layout = Layout.SYMBOLS
            "한글" -> if (full || enteringAddress) layout = Layout.HANGUL
            "⇧" -> { shifted = !shifted; return }
            "지우기" -> { raw = ""; value = "" }
            "⌫" -> { if (raw.isNotEmpty()) raw = raw.substring(0,raw.offsetByCodePoints(raw.length,-1)); value = compose(raw) }
            else -> {
                val c = if (key == "공백") " " else if (key == "↵" && fieldType == "long") "\n" else key
                if (c.length != 1) return
                val jamo = enteringAddress && layout == Layout.HANGUL && (c[0] in initial || c[0] in vowels)
                if (!full && !jamo && !AttendanceOptions.validLogin(c)) return
                val next = if (full || enteringAddress) compose(raw + c) else value + c
                if (next.length > limit) return
                if (enteringAddress && c == ".") layout = Layout.LETTERS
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

package jsgus

sealed class JsonValue {
    data class ObjectValue(val values: LinkedHashMap<String, JsonValue>) : JsonValue()
    data class ArrayValue(val values: List<JsonValue>) : JsonValue()
    data class StringValue(val value: String) : JsonValue()
    data class NumberValue(val value: Double) : JsonValue()
    data class BooleanValue(val value: Boolean) : JsonValue()
    object NullValue : JsonValue()

    fun asObject(): ObjectValue = this as? ObjectValue
        ?: throw IllegalArgumentException("Expected a JSON object.")

    fun asArray(): ArrayValue = this as? ArrayValue
        ?: throw IllegalArgumentException("Expected a JSON array.")

    fun asString(): String = (this as? StringValue)?.value
        ?: throw IllegalArgumentException("Expected a JSON string.")

    fun asNumber(): Double = (this as? NumberValue)?.value
        ?: throw IllegalArgumentException("Expected a JSON number.")

    companion object {
        fun parse(source: String): JsonValue = JsonParser(source).parse()
    }
}

private class JsonParser(private val source: String) {
    private var position = 0

    fun parse(): JsonValue {
        skipWhitespace()
        val value = parseValue()
        skipWhitespace()
        if (position != source.length) fail("Unexpected trailing content.")
        return value
    }

    private fun parseValue(): JsonValue {
        skipWhitespace()
        if (position >= source.length) fail("Expected a JSON value.")
        return when (source[position]) {
            '{' -> parseObject()
            '[' -> parseArray()
            '"' -> JsonValue.StringValue(parseString())
            't' -> {
                parseLiteral("true")
                JsonValue.BooleanValue(true)
            }
            'f' -> {
                parseLiteral("false")
                JsonValue.BooleanValue(false)
            }
            'n' -> {
                parseLiteral("null")
                JsonValue.NullValue
            }
            '-', in '0'..'9' -> parseNumber()
            else -> fail("Invalid JSON value.")
        }
    }

    private fun parseObject(): JsonValue.ObjectValue {
        expect('{')
        skipWhitespace()
        val values = linkedMapOf<String, JsonValue>()
        if (consume('}')) return JsonValue.ObjectValue(values)
        while (true) {
            skipWhitespace()
            if (position >= source.length || source[position] != '"') {
                fail("Expected an object key.")
            }
            val key = parseString()
            skipWhitespace()
            expect(':')
            if (values.containsKey(key)) fail("Duplicate object key.")
            values[key] = parseValue()
            skipWhitespace()
            if (consume('}')) return JsonValue.ObjectValue(values)
            expect(',')
        }
    }

    private fun parseArray(): JsonValue.ArrayValue {
        expect('[')
        skipWhitespace()
        val values = mutableListOf<JsonValue>()
        if (consume(']')) return JsonValue.ArrayValue(values)
        while (true) {
            values += parseValue()
            skipWhitespace()
            if (consume(']')) return JsonValue.ArrayValue(values)
            expect(',')
        }
    }

    private fun parseString(): String {
        expect('"')
        val result = StringBuilder()
        while (position < source.length) {
            val character = source[position++]
            when {
                character == '"' -> return result.toString()
                character == '\\' -> {
                    if (position >= source.length) fail("Incomplete string escape.")
                    when (val escape = source[position++]) {
                        '"', '\\', '/' -> result.append(escape)
                        'b' -> result.append('\b')
                        'f' -> result.append('\u000c')
                        'n' -> result.append('\n')
                        'r' -> result.append('\r')
                        't' -> result.append('\t')
                        'u' -> result.append(parseUnicodeEscape())
                        else -> fail("Invalid string escape.")
                    }
                }
                character.code < 0x20 -> fail("Unescaped control character in string.")
                else -> result.append(character)
            }
        }
        fail("Unterminated JSON string.")
    }

    private fun parseUnicodeEscape(): Char {
        if (position + 4 > source.length) fail("Incomplete Unicode escape.")
        var value = 0
        repeat(4) {
            val digit = source[position++].digitToIntOrNull(16)
                ?: fail("Invalid Unicode escape.")
            value = (value shl 4) or digit
        }
        return value.toChar()
    }

    private fun parseNumber(): JsonValue.NumberValue {
        val start = position
        consume('-')
        if (consume('0')) {
            if (position < source.length && source[position] in '0'..'9') {
                fail("Leading zero in JSON number.")
            }
        } else {
            requireDigits()
        }
        if (consume('.')) requireDigits()
        if (position < source.length && source[position] in "eE") {
            position++
            if (position < source.length && source[position] in "+-") position++
            requireDigits()
        }
        val number = source.substring(start, position).toDoubleOrNull()
            ?: fail("Invalid JSON number.")
        if (!number.isFinite()) fail("JSON number is outside the supported range.")
        return JsonValue.NumberValue(number)
    }

    private fun requireDigits() {
        val start = position
        while (position < source.length && source[position] in '0'..'9') position++
        if (position == start) fail("Expected a digit.")
    }

    private fun parseLiteral(literal: String) {
        if (!source.startsWith(literal, position)) fail("Invalid JSON literal.")
        position += literal.length
    }

    private fun skipWhitespace() {
        while (position < source.length && source[position] in charArrayOf(' ', '\t', '\r', '\n')) {
            position++
        }
    }

    private fun expect(character: Char) {
        if (!consume(character)) fail("Expected '$character'.")
    }

    private fun consume(character: Char): Boolean {
        if (position < source.length && source[position] == character) {
            position++
            return true
        }
        return false
    }

    private fun fail(message: String): Nothing =
        throw IllegalArgumentException("$message At character $position.")
}

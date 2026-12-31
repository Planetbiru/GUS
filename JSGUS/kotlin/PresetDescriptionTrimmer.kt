package jsgus

object PresetDescriptionTrimmer {
    const val MAX_CODE_POINTS = 60

    fun truncate(description: String): String {
        if (description.codePointCount(0, description.length) <= MAX_CODE_POINTS) {
            return description
        }

        val endIndex = description.offsetByCodePoints(0, MAX_CODE_POINTS)
        return description.substring(0, endIndex)
    }
}

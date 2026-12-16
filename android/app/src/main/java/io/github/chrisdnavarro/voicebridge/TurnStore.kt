package io.github.chrisdnavarro.voicebridge

import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Keeps the phone's conversation across app restarts, so a trip to the
 * Claude app (or Android closing Voice Bridge in the background) doesn't lose
 * it. The bridge already remembers the active session; this is the on-screen
 * history. Only the last [MAX_TURNS] are kept, in the app's private storage.
 */
class TurnStore(private val file: File) {
    fun load(): List<Turn> = try {
        if (file.exists()) decode(file.readText()) else emptyList()
    } catch (e: Exception) {
        emptyList()
    }

    fun save(turns: List<Turn>) {
        try {
            val tmp = File(file.path + ".tmp")
            tmp.writeText(encode(turns))
            if (!tmp.renameTo(file)) {
                file.delete()
                tmp.renameTo(file)
            }
        } catch (e: Exception) {
            // Losing the on-screen history is harmless; the sessions live on the PC.
        }
    }

    companion object {
        const val MAX_TURNS = 100
        /** Shown for a question whose reply never arrived because the app was closed. */
        const val INTERRUPTED = "No reply arrived here (the app was closed). Say \"Bridge, repeat\" to hear it."

        fun encode(turns: List<Turn>): String {
            val array = JSONArray()
            for (t in turns.takeLast(MAX_TURNS)) {
                array.put(
                    JSONObject()
                        .put("id", t.id)
                        .putOpt("question", t.question)
                        .putOpt("answer", t.answer)
                        .putOpt("error", t.error),
                )
            }
            return array.toString()
        }

        /** Turns still waiting when the app was closed are marked [INTERRUPTED]. */
        fun decode(json: String): List<Turn> {
            val array = JSONArray(json)
            return (0 until array.length()).map { i ->
                val o = array.getJSONObject(i)
                val turn = Turn(
                    id = o.getString("id"),
                    question = o.optStringOrNull("question"),
                    answer = o.optStringOrNull("answer"),
                    error = o.optStringOrNull("error"),
                )
                if (turn.answer == null && turn.error == null) turn.copy(error = INTERRUPTED) else turn
            }
        }

        private fun JSONObject.optStringOrNull(key: String): String? = if (has(key) && !isNull(key)) getString(key) else null
    }
}

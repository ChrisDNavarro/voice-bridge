package io.github.chrisdnavarro.voicebridge

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * App settings. The bridge token is encrypted with an AES-256-GCM key that
 * lives in the Android Keystore and never leaves it; only the ciphertext is
 * stored in SharedPreferences. Backups are off (allowBackup=false).
 */
class SettingsStore(context: Context) {
    private val prefs = context.getSharedPreferences("voice_bridge", Context.MODE_PRIVATE)

    var host: String
        get() = prefs.getString(KEY_HOST, "") ?: ""
        set(v) = prefs.edit().putString(KEY_HOST, v.trim()).apply()

    var port: Int
        get() = prefs.getInt(KEY_PORT, 8765)
        set(v) = prefs.edit().putInt(KEY_PORT, v).apply()

    /** TTS voice name, or null for the engine default. */
    var voiceName: String?
        get() = prefs.getString(KEY_VOICE, null)
        set(v) = prefs.edit().putString(KEY_VOICE, v).apply()

    /** The bridge's active target from the last reply, shown on the talk screen. */
    var lastTarget: String?
        get() = prefs.getString(KEY_TARGET, null)
        set(v) = prefs.edit().putString(KEY_TARGET, v).apply()

    var speechRate: Float
        get() = prefs.getFloat(KEY_RATE, 1.0f)
        set(v) = prefs.edit().putFloat(KEY_RATE, v).apply()

    /** Hear through the earbuds' microphone when they're connected (M5). */
    var earbudMic: Boolean
        get() = prefs.getBoolean(KEY_EARBUD_MIC, true)
        set(v) = prefs.edit().putBoolean(KEY_EARBUD_MIC, v).apply()

    /** After a reply, listen for the next question without a tap (M5). */
    var keepListening: Boolean
        get() = prefs.getBoolean(KEY_KEEP_LISTENING, true)
        set(v) = prefs.edit().putBoolean(KEY_KEEP_LISTENING, v).apply()

    fun hasToken(): Boolean = prefs.contains(KEY_TOKEN)

    /** The decrypted token, or null if none is saved or it can't be decrypted. */
    fun token(): String? = prefs.getString(KEY_TOKEN, null)?.let(TokenCipher::decrypt)

    fun saveToken(token: String) {
        prefs.edit().putString(KEY_TOKEN, TokenCipher.encrypt(token.trim())).apply()
    }

    val isConfigured: Boolean
        get() = TailscaleHost.isAllowed(host) && hasToken()

    private companion object {
        const val KEY_HOST = "host"
        const val KEY_PORT = "port"
        const val KEY_TOKEN = "token_enc"
        const val KEY_VOICE = "voice"
        const val KEY_RATE = "speech_rate"
        const val KEY_TARGET = "last_target"
        const val KEY_EARBUD_MIC = "earbud_mic"
        const val KEY_KEEP_LISTENING = "keep_listening"
    }
}

private object TokenCipher {
    private const val ALIAS = "voice_bridge_token_key"
    private const val TRANSFORM = "AES/GCM/NoPadding"

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return b64(cipher.iv) + ":" + b64(sealed)
    }

    fun decrypt(stored: String): String? = try {
        val (iv, sealed) = stored.split(":", limit = 2).map { Base64.decode(it, Base64.NO_WRAP) }
        val cipher = Cipher.getInstance(TRANSFORM).apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, iv)) }
        String(cipher.doFinal(sealed), Charsets.UTF_8)
    } catch (e: Exception) {
        null
    }

    private fun b64(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)
}

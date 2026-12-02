package expo.modules.deviceattest

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * Android key attestation (https://developer.android.com/privacy-and-security/security-key-attestation):
 * the keystore signs a certificate for our key that carries the server's challenge, this app's
 * package name and the digest of its signing certificate, up to Google's attestation root. The
 * private key never leaves the secure hardware; it only signs feedback (src/core/feedback).
 */
class DeviceAttestModule : Module() {
  private val alias = "pkuharness.feedback"

  private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun generate(challenge: ByteArray, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setAttestationChallenge(challenge)
    if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) spec.setIsStrongBoxBacked(true)
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, "AndroidKeyStore").apply {
      initialize(spec.build())
      generateKeyPair()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("DeviceAttest")

    AsyncFunction("attest") { challenge: String ->
      val bytes = challenge.toByteArray(Charsets.UTF_8)
      if (bytes.isEmpty() || bytes.size > 128) throw CodedException("ERR_CHALLENGE", "Challenge must be 1–128 bytes", null)
      keyStore().deleteEntry(alias)
      // StrongBox first (a separate secure chip on newer phones); the TEE otherwise.
      // (StrongBoxUnavailableException is API 28+, so any failure here falls back.)
      val strongBox = try {
        generate(bytes, true)
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
      } catch (e: Exception) {
        try {
          generate(bytes, false)
        } catch (e2: Exception) {
          throw CodedException("ERR_KEYSTORE", e2.message ?: "Key generation failed", e2)
        }
        false
      }
      val chain = keyStore().getCertificateChain(alias)
        ?: throw CodedException("ERR_UNSUPPORTED", "This phone does not support key attestation", null)
      mapOf("chain" to chain.map { Base64.encodeToString(it.encoded, Base64.NO_WRAP) }, "strongBox" to strongBox)
    }

    AsyncFunction("sign") { text: String ->
      val key = keyStore().getKey(alias, null) as? PrivateKey
        ?: throw CodedException("ERR_NO_KEY", "No feedback key yet", null)
      val sig = Signature.getInstance("SHA256withECDSA").apply {
        initSign(key)
        update(text.toByteArray(Charsets.UTF_8))
      }.sign()
      Base64.encodeToString(sig, Base64.NO_WRAP)
    }

    Function("hasKey") { keyStore().containsAlias(alias) }

    Function("reset") { keyStore().deleteEntry(alias) }
  }
}

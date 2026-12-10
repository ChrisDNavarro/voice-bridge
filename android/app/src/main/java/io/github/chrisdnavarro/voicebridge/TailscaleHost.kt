package io.github.chrisdnavarro.voicebridge

/**
 * The app only ever talks to Tailscale addresses: IPv4 in 100.64.0.0/10
 * (100.64.x.x to 100.127.x.x) or a MagicDNS name ending in ".ts.net".
 * This is what makes plain ws:// acceptable (see network_security_config.xml).
 */
object TailscaleHost {
    private val dnsName = Regex("^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+ts\\.net$")

    /** Returns null when [host] is allowed, otherwise a reason to show the user. */
    fun problem(host: String): String? {
        val h = host.trim()
        if (h.isEmpty()) return "Enter the PC's Tailscale address."

        val parts = h.split(".")
        if (parts.size == 4 && parts.all { it.isNotEmpty() && it.length <= 3 && it.all(Char::isDigit) }) {
            val n = parts.map { it.toInt() }
            if (n.any { it > 255 }) return "That isn't a valid IP address."
            return if (n[0] == 100 && n[1] in 64..127) {
                null
            } else {
                "Only Tailscale addresses are allowed (100.64.x.x to 100.127.x.x)."
            }
        }

        if (dnsName.matches(h.lowercase())) return null
        return "Only Tailscale addresses are allowed: 100.x.y.z or a name ending in .ts.net."
    }

    fun isAllowed(host: String): Boolean = problem(host) == null

    /** Returns null when [port] is a valid TCP port, otherwise a reason. */
    fun portProblem(port: String): String? {
        val p = port.trim().toIntOrNull() ?: return "Port must be a number."
        return if (p in 1..65535) null else "Port must be from 1 to 65535."
    }
}

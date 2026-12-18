package io.github.chrisdnavarro.voicebridge

import android.Manifest
import android.app.KeyguardManager
import android.app.role.RoleManager
import android.content.Context
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner

class MainActivity : ComponentActivity() {
    private val conversation by lazy { Conversation.get(application) }
    /** A hands-free trigger arrived; it is handled once the activity is resumed (in the foreground). */
    private var pendingTrigger = false
    /** Shown over the lock screen because of a trigger; undone when the activity leaves the screen. */
    private var overLockScreen = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        Notices.createChannels(this)
        if (savedInstanceState == null) noteTrigger(intent)
        setContent {
            VoiceBridgeTheme {
                val vm = conversation
                var showSettings by rememberSaveable { mutableStateOf(!vm.isConfigured && !isLocked()) }
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    if (showSettings) {
                        BackHandler(enabled = vm.isConfigured) { showSettings = false }
                        SettingsScreen(vm, onDone = { showSettings = false })
                    } else {
                        TalkScreen(vm, onOpenSettings = {
                            vm.stopSpeaking()
                            // Never show settings (host, token) over the lock screen.
                            whenUnlocked { showSettings = true }
                        })
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        noteTrigger(intent)
    }

    override fun onStart() {
        super.onStart()
        conversation.visible = true
        conversation.openClaudeApp = ::openClaudeApp
        Notices.clearReply(this)
    }

    override fun onResume() {
        super.onResume()
        if (pendingTrigger) {
            pendingTrigger = false
            val hasMic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) ==
                PackageManager.PERMISSION_GRANTED
            if (hasMic) conversation.onTrigger() else conversation.permissionDenied()
        }
    }

    override fun onStop() {
        super.onStop()
        conversation.visible = false
        conversation.openClaudeApp = null
        if (overLockScreen) {
            // The turn carries on in VoiceService; the next power press shows the lock screen again.
            overLockScreen = false
            showOverLockScreen(false)
        }
    }

    private fun noteTrigger(intent: Intent?) {
        if (!Trigger.isTrigger(intent?.action)) return
        pendingTrigger = true
        overLockScreen = true
        showOverLockScreen(true)
    }

    private fun showOverLockScreen(on: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(on)
            setTurnScreenOn(on)
        } else {
            @Suppress("DEPRECATION")
            val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            if (on) window.addFlags(flags) else window.clearFlags(flags)
        }
    }

    /**
     * "Waldo, open Claude": hand off to the Claude app's assistant (voice)
     * screen, or just open the app. It doesn't show over the lock screen, so
     * unlock first. Returns something to say, or null.
     */
    private fun openClaudeApp(): String? {
        val intent = claudeAppIntent() ?: return "The Claude app isn't installed."
        if (!isLocked()) {
            startActivity(intent)
            return null
        }
        whenUnlocked {
            try {
                startActivity(intent)
            } catch (e: ActivityNotFoundException) {
                conversation.announce("I couldn't open the Claude app.")
            }
        }
        return "Unlock your phone to open Claude."
    }

    private fun claudeAppIntent(): Intent? {
        val tries = listOf(Intent.ACTION_ASSIST, Intent.ACTION_VOICE_COMMAND).map { action ->
            Intent(action).setPackage(PhoneCommands.CLAUDE_PACKAGE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return tries.firstOrNull { it.resolveActivity(packageManager) != null }
            ?: packageManager.getLaunchIntentForPackage(PhoneCommands.CLAUDE_PACKAGE)
    }

    private fun isLocked(): Boolean = getSystemService(KeyguardManager::class.java).isKeyguardLocked

    private fun whenUnlocked(action: () -> Unit) {
        val keyguard = getSystemService(KeyguardManager::class.java)
        if (!keyguard.isKeyguardLocked) {
            action()
            return
        }
        keyguard.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = action()
        })
    }
}

// --- Theme ---------------------------------------------------------------------

private val Ink = Color(0xFF1C1A17)
private val Paper = Color(0xFFF4EFE6)
private val Vermilion = Color(0xFFC8442C)

@Composable
fun VoiceBridgeTheme(content: @Composable () -> Unit) {
    val scheme = if (isSystemInDarkTheme()) {
        darkColorScheme(
            primary = Color(0xFFE9806B), onPrimary = Color(0xFF2A0E07),
            background = Color(0xFF151412), onBackground = Paper,
            surface = Color(0xFF151412), onSurface = Paper,
            surfaceVariant = Color(0xFF2A2724), onSurfaceVariant = Color(0xFFD8D1C5),
        )
    } else {
        lightColorScheme(
            primary = Vermilion, onPrimary = Color.White,
            background = Paper, onBackground = Ink,
            surface = Paper, onSurface = Ink,
            surfaceVariant = Color(0xFFE8E1D4), onSurfaceVariant = Color(0xFF4A453D),
        )
    }
    MaterialTheme(colorScheme = scheme, content = content)
}

// --- Talk screen ---------------------------------------------------------------

@Composable
fun TalkScreen(vm: Conversation, onOpenSettings: () -> Unit) {
    val state = vm.state
    val context = LocalView.current.context
    val askMic = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        if (granted[Manifest.permission.RECORD_AUDIO] == true) vm.onTalkTapped() else vm.permissionDenied()
    }
    val onTap = {
        val needsMic = state.phase == Phase.IDLE
        val hasMic = ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        if (needsMic && !hasMic) askMic.launch(startPermissions()) else vm.onTalkTapped()
    }

    Column(Modifier.fillMaxSize().safeDrawingPadding()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("Voice Bridge", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
                state.target?.let {
                    Text(
                        it,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            TextButton(onClick = onOpenSettings) { Text("Settings") }
        }

        val listState = rememberLazyListState()
        LaunchedEffect(state.turns.size, state.turns.lastOrNull()?.answer, state.turns.lastOrNull()?.error) {
            if (state.turns.isNotEmpty()) listState.animateScrollToItem(state.turns.lastIndex)
        }
        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth().padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (state.turns.isEmpty()) {
                item {
                    Text(
                        "Tap the circle, ask your question, and pause. The answer plays in your earbuds.",
                        modifier = Modifier.padding(top = 24.dp),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            items(state.turns, key = { it.id }) { turn -> TurnView(turn) }
        }

        Column(
            Modifier.fillMaxWidth().padding(bottom = 24.dp, top = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            val caption = when (state.phase) {
                Phase.IDLE -> "Tap to talk"
                Phase.LISTENING -> state.partial.ifEmpty { "Listening…" }
                Phase.THINKING -> "Claude is working · tap to talk"
                Phase.SPEAKING -> "Speaking · tap to stop"
            }
            Text(
                caption,
                modifier = Modifier.padding(horizontal = 24.dp).height(48.dp),
                style = MaterialTheme.typography.bodyLarge,
                maxLines = 2,
            )
            TalkButton(state.phase, onTap)
            state.notice?.let {
                Text(
                    it,
                    modifier = Modifier.padding(top = 12.dp, start = 24.dp, end = 24.dp).clickable { vm.clearNotice() },
                    color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
        }
    }
}

/** The microphone, plus (Android 13+) notifications for replies that land while the app is away. */
private fun startPermissions(): Array<String> =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.POST_NOTIFICATIONS)
    } else {
        arrayOf(Manifest.permission.RECORD_AUDIO)
    }

@Composable
private fun TurnView(turn: Turn) {
    Column(Modifier.fillMaxWidth()) {
        if (turn.question != null) {
            Text(
                turn.question,
                modifier = Modifier
                    .align(Alignment.End)
                    .widthIn(max = 300.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            )
            Spacer(Modifier.height(6.dp))
        }
        when {
            turn.answer != null -> Text(turn.answer, modifier = Modifier.padding(end = 24.dp))
            turn.error != null -> Text(turn.error, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(end = 24.dp))
            else -> Text("…", color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

/** The talk button: Waldo's mark. Breathes while listening, pulses while Claude works, reddens while speaking. */
@Composable
private fun TalkButton(phase: Phase, onTap: () -> Unit) {
    val motion = rememberInfiniteTransition(label = "talk")
    val pulse by motion.animateFloat(0.3f, 1f, infiniteRepeatable(tween(1100), RepeatMode.Reverse), label = "pulse")
    val breath by motion.animateFloat(0.94f, 1.06f, infiniteRepeatable(tween(900), RepeatMode.Reverse), label = "breath")
    val tint = when (phase) {
        Phase.SPEAKING -> MaterialTheme.colorScheme.primary
        else -> MaterialTheme.colorScheme.onBackground
    }
    val label = when (phase) {
        Phase.IDLE -> "Talk"
        Phase.LISTENING -> "Stop listening"
        Phase.THINKING -> "Waiting for Claude"
        Phase.SPEAKING -> "Stop speaking"
    }
    Box(
        Modifier
            .size(200.dp)
            .clip(CircleShape)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .clickable(onClick = onTap)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Image(
            painter = painterResource(R.drawable.ic_waldo),
            contentDescription = null,
            colorFilter = ColorFilter.tint(tint),
            modifier = Modifier
                .size(180.dp)
                .scale(if (phase == Phase.LISTENING) breath else 1f)
                .alpha(if (phase == Phase.THINKING) pulse else 1f),
        )
    }
}

// --- Hands-free settings (M5) ------------------------------------------------

@Composable
private fun HandsFreeSettings(vm: Conversation) {
    val context = LocalView.current.context
    var earbudMic by remember { mutableStateOf(vm.settings.earbudMic) }
    var keepListening by remember { mutableStateOf(vm.settings.keepListening) }
    // Re-read when the screen comes back from the system's assistant settings.
    var assistant by remember { mutableStateOf(isDefaultAssistant(context)) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.currentStateFlow.collect { if (it == Lifecycle.State.RESUMED) assistant = isDefaultAssistant(context) }
    }

    Text("Hands-free", style = MaterialTheme.typography.titleMedium)
    Text(
        if (assistant) {
            "Voice Bridge is the phone's digital assistant: the assistant gesture and the earbud's voice-assistant gesture start a question, even when the phone is locked."
        } else {
            "Make Voice Bridge the phone's digital assistant to start a question from the earbuds or the assistant gesture, even when the phone is locked."
        },
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium,
    )
    OutlinedButton(onClick = { openAssistantSettings(context) }) {
        Text(if (assistant) "Assistant settings" else "Choose digital assistant")
    }
    SwitchRow(
        title = "Keep listening after replies",
        detail = "No tap between questions. Say \"goodbye\" or \"Waldo, stop listening\" to end, or stay quiet for 2 minutes.",
        checked = keepListening,
        onChange = { keepListening = it; vm.chooseKeepListening(it) },
    )
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("Use the earbud microphone")
            Text(
                "When earbuds are connected. Turn off if listening fails with them.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        Switch(checked = earbudMic, onCheckedChange = { earbudMic = it; vm.chooseEarbudMic(it) })
    }
}

@Composable
private fun SwitchRow(title: String, detail: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title)
            Text(detail, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
        }
        Switch(checked = checked, onCheckedChange = onChange)
    }
}

private fun isDefaultAssistant(context: Context): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
        context.getSystemService(RoleManager::class.java).isRoleHeld(RoleManager.ROLE_ASSISTANT)

/** The assistant can't be requested with a dialog; open the system page where it is chosen. */
private fun openAssistantSettings(context: Context) {
    val pages = listOf(Settings.ACTION_VOICE_INPUT_SETTINGS, Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS, Settings.ACTION_SETTINGS)
    for (page in pages) {
        try {
            context.startActivity(Intent(page))
            return
        } catch (e: ActivityNotFoundException) {
            // Try the next one.
        }
    }
}

// --- Settings screen -----------------------------------------------------------

@Composable
fun SettingsScreen(vm: Conversation, onDone: () -> Unit) {
    var host by rememberSaveable { mutableStateOf(vm.settings.host) }
    var port by rememberSaveable { mutableStateOf(vm.settings.port.toString()) }
    var token by remember { mutableStateOf("") }
    var message by rememberSaveable { mutableStateOf<String?>(null) }
    var rate by remember { mutableFloatStateOf(vm.settings.speechRate) }
    var voiceMenu by remember { mutableStateOf(false) }
    val hasToken = vm.settings.hasToken()

    Column(
        Modifier
            .fillMaxSize()
            .safeDrawingPadding()
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Settings", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)

        Text("Bridge", style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(
            value = host, onValueChange = { host = it },
            label = { Text("PC's Tailscale address") },
            placeholder = { Text("100.x.y.z") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = port, onValueChange = { port = it.filter(Char::isDigit).take(5) },
            label = { Text("Port") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = token, onValueChange = { token = it },
            label = { Text(if (hasToken) "Token (saved; leave blank to keep)" else "Token") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Button(onClick = {
                val problem = vm.saveSettings(host, port, token)
                message = problem ?: "Saved."
                if (problem == null) token = ""
            }) { Text("Save") }
            OutlinedButton(
                enabled = !vm.checking,
                onClick = {
                    val problem = vm.saveSettings(host, port, token)
                    if (problem != null) {
                        message = problem
                    } else {
                        token = ""
                        message = "Testing…"
                        vm.testConnection { message = it }
                    }
                },
            ) { Text(if (vm.checking) "Testing…" else "Test connection") }
        }
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary) }

        Spacer(Modifier.height(8.dp))
        Text("Voice", style = MaterialTheme.typography.titleMedium)
        Box {
            val current = vm.voices.firstOrNull { it.name == vm.settings.voiceName }?.label ?: "Phone default"
            OutlinedButton(onClick = { voiceMenu = true }, modifier = Modifier.fillMaxWidth()) {
                Text(current, maxLines = 1)
            }
            DropdownMenu(expanded = voiceMenu, onDismissRequest = { voiceMenu = false }) {
                DropdownMenuItem(text = { Text("Phone default") }, onClick = { vm.chooseVoice(null); voiceMenu = false })
                vm.voices.forEach { v ->
                    DropdownMenuItem(text = { Text(v.label) }, onClick = { vm.chooseVoice(v.name); voiceMenu = false })
                }
            }
        }
        Text("Speed: ${"%.1f".format(rate)}×")
        Slider(
            value = rate,
            onValueChange = { rate = (it * 10).toInt() / 10f },
            onValueChangeFinished = { vm.chooseRate(rate) },
            valueRange = 0.5f..2.0f,
            steps = 14,
        )
        OutlinedButton(onClick = { vm.previewVoice() }) { Text("Preview voice") }

        Spacer(Modifier.height(8.dp))
        HandsFreeSettings(vm)

        Spacer(Modifier.height(8.dp))
        Button(
            enabled = vm.isConfigured,
            onClick = { vm.stopSpeaking(); onDone() },
            modifier = Modifier.fillMaxWidth(),
        ) { Text("Done") }
    }
}

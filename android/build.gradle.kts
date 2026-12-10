// Versions are pinned to what the Unity-bundled Android SDK provides
// (platforms 33-35, build-tools 34.0.0), so the build never needs to
// download SDK components. See CLAUDE.md, M2 "Build".
plugins {
    id("com.android.application") version "8.7.3" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
}

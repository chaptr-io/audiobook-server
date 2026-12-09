import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val versionPropsFile = file("version.properties")
val versionProps = Properties().apply {
    if (versionPropsFile.exists()) {
        versionPropsFile.inputStream().use { load(it) }
    }
}
val currentVersionCode = versionProps.getProperty("versionCode")?.toIntOrNull() ?: 0
val resolvedVersionName = versionProps.getProperty("versionName")?.trim()?.takeIf { it.isNotEmpty() } ?: "1.0.0"
val requestedTasks = gradle.startParameter.taskNames
val shouldBumpVersion = !project.hasProperty("skipVersionBump") &&
    requestedTasks.any { task ->
        val name = task.substringAfterLast(':')
        name == "assemble" || name.startsWith("assemble") || name.startsWith("bundle")
    }
val resolvedVersionCode = if (shouldBumpVersion) currentVersionCode + 1 else maxOf(currentVersionCode, 1)
if (shouldBumpVersion) {
    versionProps.setProperty("versionName", resolvedVersionName)
    versionProps.setProperty("versionCode", resolvedVersionCode.toString())
    versionPropsFile.outputStream().use {
        versionProps.store(it, "Managed by Gradle (versionCode) and ./dev bump-android (versionName)")
    }
}

android {
    namespace = "com.audiobookserver.app"
    compileSdk {
        version = release(37) {
            minorApiLevel = 2
        }
    }

    defaultConfig {
        applicationId = "com.audiobookserver.app"
        minSdk = 26
        targetSdk = 36
        versionCode = resolvedVersionCode
        versionName = resolvedVersionName

        manifestPlaceholders["coverProviderAuthority"] = "${applicationId}.covers"
        manifestPlaceholders["fileProviderAuthority"] = "${applicationId}.fileprovider"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        getByName("debug") {
            val customKeystorePath = providers.gradleProperty("debugKeystorePath").orNull
                ?: System.getenv("ANDROID_DEBUG_KEYSTORE_PATH")
            if (!customKeystorePath.isNullOrBlank()) {
                val keystoreFile = file(customKeystorePath)
                require(keystoreFile.isFile) {
                    "Configured debug keystore not found: ${keystoreFile.absolutePath}"
                }
                storeFile = keystoreFile
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.browser)

    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.session)
    implementation(libs.androidx.media3.datasource.okhttp)
    implementation(libs.androidx.media3.common)

    implementation(libs.androidx.work.runtime)

    implementation(libs.okhttp)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.guava)

    testImplementation(libs.junit)
    testImplementation(libs.mockk)
    testImplementation(libs.kotlinx.coroutines.test)
}

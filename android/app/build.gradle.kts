import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.detekt)
}

val versionPropsText = providers.fileContents(layout.projectDirectory.file("version.properties"))
    .asText
    .orNull
val versionProps = Properties().apply {
    if (versionPropsText != null) {
        load(versionPropsText.reader())
    }
}
val currentVersionCode = versionProps.getProperty("versionCode")?.toIntOrNull() ?: 1
val resolvedVersionName = versionProps.getProperty("versionName")?.trim()?.takeIf { it.isNotEmpty() } ?: "1.0.0"
val resolvedVersionCode = maxOf(currentVersionCode, 1)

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

        manifestPlaceholders["coverProviderAuthority"] = "$applicationId.covers"
        manifestPlaceholders["fileProviderAuthority"] = "$applicationId.fileprovider"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    val releaseKeystorePath = providers.gradleProperty("releaseKeystorePath")
        .orElse(providers.environmentVariable("ANDROID_RELEASE_KEYSTORE_PATH"))
        .orNull
    val releaseStorePassword = providers.environmentVariable("ANDROID_RELEASE_KEYSTORE_PASSWORD").orNull
    val releaseKeyAlias = providers.environmentVariable("ANDROID_RELEASE_KEY_ALIAS").orNull
    val releaseKeyPassword = providers.environmentVariable("ANDROID_RELEASE_KEY_PASSWORD").orNull
    val hasReleaseSigning = listOf(
        releaseKeystorePath,
        releaseStorePassword,
        releaseKeyAlias,
        releaseKeyPassword,
    ).all { !it.isNullOrBlank() }

    signingConfigs {
        getByName("debug") {
            val customKeystorePath = providers.gradleProperty("debugKeystorePath")
                .orElse(providers.environmentVariable("ANDROID_DEBUG_KEYSTORE_PATH"))
                .orNull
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
        if (hasReleaseSigning) {
            create("release") {
                val keystoreFile = file(releaseKeystorePath!!)
                require(keystoreFile.isFile) {
                    "Configured release keystore not found: ${keystoreFile.absolutePath}"
                }
                storeFile = keystoreFile
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    val allowDebugSigningForRelease = providers.gradleProperty("allowDebugSigningForRelease").isPresent
    val requestedTasks = gradle.startParameter.taskNames
    val buildingReleaseBundleOrApk = requestedTasks.any { task ->
        val name = task.substringAfterLast(':')
        name == "assembleRelease" || name == "bundleRelease" || name == "assemble" || name == "bundle"
    }
    if (buildingReleaseBundleOrApk && !hasReleaseSigning && !allowDebugSigningForRelease) {
        throw GradleException(
            "Release signing credentials (ANDROID_RELEASE_KEYSTORE_PATH, ANDROID_RELEASE_KEYSTORE_PASSWORD, " +
                "ANDROID_RELEASE_KEY_ALIAS, ANDROID_RELEASE_KEY_PASSWORD) are required for release builds. " +
                "Pass -PallowDebugSigningForRelease to opt into debug signing for local verification."
        )
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = if (hasReleaseSigning) {
                signingConfigs.getByName("release")
            } else if (allowDebugSigningForRelease) {
                signingConfigs.getByName("debug")
            } else {
                null
            }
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

    androidResources {
        localeFilters += listOf(
            "en",
            "es",
            "de",
            "fr",
            "pt-rBR",
            "it",
            "nl",
            "pl",
            "ja",
            "zh-rCN",
            "ru",
            "ko",
            "sv",
            "nb",
            "da",
            "ar",
            "he",
            "iw",
        )
    }

    packaging {
        resources {
            excludes += listOf(
                "/META-INF/{AL2.0,LGPL2.1}",
                "DebugProbesKt.bin",
                "META-INF/*.version",
            )
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
        unitTests.isIncludeAndroidResources = true
    }

    lint {
        abortOnError = true
        warningsAsErrors = false
        checkReleaseBuilds = false
        baseline = file("lint-baseline.xml")
    }
}

detekt {
    buildUponDefaultConfig = true
    config.setFrom(rootProject.file("config/detekt/detekt.yml"))
    baseline = rootProject.file("config/detekt/baseline.xml")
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

    debugImplementation(libs.androidx.ui.test.manifest)

    testImplementation(libs.junit)
    testImplementation(libs.mockk)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.work.testing)
    testImplementation(libs.androidx.test.core.ktx)
    testImplementation(libs.androidx.ui.test.junit4)

    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.test.core.ktx)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.rules)
    androidTestImplementation(libs.androidx.ui.test.junit4)
}

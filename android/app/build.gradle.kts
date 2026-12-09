import java.net.URI
import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

val productionApi = "https://airang-backend-7m7p.onrender.com/api/v1"
val apiBase = providers.gradleProperty("airangApiBaseUrl").orElse(productionApi).get().trim().trimEnd('/')
val endpoint = URI(apiBase)
require(endpoint.scheme == "https" && !endpoint.host.isNullOrBlank() &&
    endpoint.userInfo == null && endpoint.query == null && endpoint.fragment == null) {
    "airangApiBaseUrl must be an HTTPS base URL including the API path (e.g. /api/v1)"
}

// Each browser callback belongs to one API environment and its matching signing certificate.
val googleReturnHost = endpoint.host.lowercase().takeIf { host ->
    endpoint.port == -1 && ':' !in host && (apiBase == productionApi || host != URI(productionApi).host)
}.orEmpty()

android {
    namespace = "com.airang.app"
    compileSdk = 37
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "com.airang.app"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    flavorDimensions += "data"
    productFlavors {
        create("mock") {
            dimension = "data"
            applicationIdSuffix = ".mock"
            buildConfigField("Boolean", "MOCK_MODE", "true")
            resValue("string", "app_name", "AIRANG · 로컬")
        }
        create("real") {
            dimension = "data"
            buildConfigField("Boolean", "MOCK_MODE", "false")
            buildConfigField("String", "API_BASE_URL", "\"$apiBase\"")
            buildConfigField("String", "GOOGLE_RETURN_HOST", "\"$googleReturnHost\"")
            manifestPlaceholders["googleReturnHost"] = googleReturnHost.ifEmpty { "google-return-disabled.invalid" }
            manifestPlaceholders["googleReturnVerified"] = googleReturnHost.isNotEmpty().toString()
            if (apiBase != productionApi) {
                // An alternate server must have its own sessions, cached records and URI grants.
                val id = MessageDigest.getInstance("SHA-256").digest(apiBase.toByteArray())
                    .take(6).joinToString("") { "%02x".format(it) }
                applicationIdSuffix = ".env$id"
            }
            resValue("string", "app_name", "AIRANG")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions { animationsDisabled = true }
    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    add("realImplementation", "androidx.browser:browser:1.10.0")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.compose.ui:ui:1.10.4")
    implementation("androidx.compose.animation:animation:1.10.4")
    implementation("androidx.compose.foundation:foundation:1.10.4")
    implementation("androidx.compose.material3:material3:1.4.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.11.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("com.caverock:androidsvg-aar:1.4")
    debugImplementation("androidx.compose.ui:ui-tooling:1.10.4")
    debugImplementation("androidx.compose.ui:ui-test-manifest:1.10.4")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.7.0")
    androidTestImplementation("androidx.compose.ui:ui-test-junit4:1.10.4")
}

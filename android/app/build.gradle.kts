plugins {
    id("com.android.application")
}

android {
    namespace = "com.voidctrl.remote"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.voidctrl.remote"
        minSdk = 24
        targetSdk = 34
        versionCode = 13
        versionName = "1.6.4"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(files("libs/zxing-core.jar"))
}


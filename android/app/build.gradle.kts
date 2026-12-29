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
        versionCode = 24
        versionName = "1.7.2"
    }

    signingConfigs {
        create("release") {
            storeFile = rootProject.file("voidctrl.keystore")
            storePassword = "voidctrl"
            keyAlias = "voidctrl"
            keyPassword = "voidctrl"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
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


# Keep @JavascriptInterface methods and bridge class
-keepattributes JavascriptInterface,Annotation,Signature,InnerClasses,EnclosingMethod,RuntimeVisibleAnnotations
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.audiobookserver.app.ui.AudiobookJsBridge { *; }

# Keep kotlinx.serialization serializers & DTOs
-keepclassmembers class kotlinx.serialization.json.** { *; }
-keepclasseswithmembers class * {
    kotlinx.serialization.KSerializer serializer(...);
}
-keep,includedescriptorclasses class com.audiobookserver.app.data.**$$serializer { *; }
-keep,includedescriptorclasses class com.audiobookserver.app.ui.**$$serializer { *; }
-keepclassmembers class com.audiobookserver.app.data.** {
    *** Companion;
}
-keepclassmembers class com.audiobookserver.app.ui.** {
    *** Companion;
}

# Keep BuildConfig
-keep class com.audiobookserver.app.BuildConfig { *; }

# Suppress optional desktop/JVM warnings from OkHttp / BouncyCastle
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn okhttp3.internal.platform.**
-dontwarn javax.annotation.**
-dontwarn com.google.errorprone.annotations.**

# Keep constructors stripped by AGP 9 strictFullModeForKeepRules on legacy AndroidX bare -keep rules
-keep class * extends androidx.room.RoomDatabase {
    <init>();
}
-keep class * extends androidx.work.InputMerger {
    <init>();
}
-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
-keep class * implements androidx.versionedparcelable.VersionedParcelable {
    <init>();
}

# Keep AndroidX WebKit & Chromium boundary glue for async WebView startup
-keep class androidx.webkit.** { *; }
-keep class org.chromium.support_lib_boundary.** { *; }

# Keep OkHttp 5 AndroidX App Startup initializer
-keep class okhttp3.internal.platform.PlatformInitializer { *; }

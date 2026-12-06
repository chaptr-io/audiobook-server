FROM eclipse-temurin:17-jdk-jammy

ENV ANDROID_HOME=/opt/android-sdk \
    GRADLE_USER_HOME=/gradle-cache \
    PATH="/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:/opt/gradle/bin:${PATH}"

RUN apt-get update && apt-get install -y --no-install-recommends \
      curl \
      unzip \
      git \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install Android SDK Command-Line Tools & API 37.2
RUN mkdir -p /opt/android-sdk/cmdline-tools \
    && curl -fsSL https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -o /tmp/cmdline-tools.zip \
    && unzip -q /tmp/cmdline-tools.zip -d /opt/android-sdk/cmdline-tools \
    && mv /opt/android-sdk/cmdline-tools/cmdline-tools /opt/android-sdk/cmdline-tools/latest \
    && rm /tmp/cmdline-tools.zip \
    && yes | sdkmanager --licenses > /dev/null \
    && sdkmanager "platform-tools" "platforms;android-37.2" "build-tools;37.0.0"

# Install Gradle 9.9.2 so wrapperless or wrapper-bootstrapped builds work smoothly
RUN curl -fsSL https://services.gradle.org/distributions/gradle-9.9.2-bin.zip -o /tmp/gradle.zip \
    && unzip -q /tmp/gradle.zip -d /opt \
    && mv /opt/gradle-9.9.2 /opt/gradle \
    && rm /tmp/gradle.zip

WORKDIR /app/android

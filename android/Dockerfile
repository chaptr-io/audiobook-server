FROM eclipse-temurin:17-jdk-jammy@sha256:8fa8154a51eb54bcc7d2579576ed1003beeb81e1efd6b9b2e2bee92d3e42ece3

ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_USER_HOME=/home/android/.android \
    GRADLE_USER_HOME=/gradle-cache \
    PATH="/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:/opt/gradle/bin:${PATH}"

RUN apt-get update && apt-get install -y --no-install-recommends \
      curl \
      unzip \
      git \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install Android SDK Command-Line Tools & API 37.2
ARG ANDROID_CMDLINE_TOOLS_SHA1=d313adb7aedccf6cf0cfca51ec180f0059f5f8f8
RUN mkdir -p /opt/android-sdk/cmdline-tools \
    && curl -fsSL https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip -o /tmp/cmdline-tools.zip \
    && echo "${ANDROID_CMDLINE_TOOLS_SHA1}  /tmp/cmdline-tools.zip" | sha1sum -c - \
    && unzip -q /tmp/cmdline-tools.zip -d /opt/android-sdk/cmdline-tools \
    && mv /opt/android-sdk/cmdline-tools/cmdline-tools /opt/android-sdk/cmdline-tools/latest \
    && rm /tmp/cmdline-tools.zip \
    && yes | sdkmanager --licenses > /dev/null \
    && sdkmanager "platform-tools" "platforms;android-37.2" "build-tools;37.0.0"

# Install Gradle 9.9.2 so wrapperless or wrapper-bootstrapped builds work smoothly
ARG GRADLE_SHA256=971fcd7150ca4ba04852c0b2ca0d2d0ab9468e14b03473eab19528809914c76b
RUN curl -fsSL https://services.gradle.org/distributions/gradle-9.9.2-bin.zip -o /tmp/gradle.zip \
    && echo "${GRADLE_SHA256}  /tmp/gradle.zip" | sha256sum -c - \
    && unzip -q /tmp/gradle.zip -d /opt \
    && mv /opt/gradle-9.9.2 /opt/gradle \
    && rm /tmp/gradle.zip

RUN groupadd --gid 1000 android \
    && useradd --uid 1000 --gid 1000 --create-home --shell /bin/bash android \
    && mkdir -p /home/android/.android /gradle-cache /app/android \
    && chown -R android:android /home/android /gradle-cache /app /opt/android-sdk

USER android
WORKDIR /app/android

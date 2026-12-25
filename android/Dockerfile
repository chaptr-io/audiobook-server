FROM eclipse-temurin:21-jdk-noble@sha256:94b1944cddd1829ecf6adec6f7b0dd9eb8727320d91309cf053ee9429baf5630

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

# Install Gradle 9.9.4 so wrapperless or wrapper-bootstrapped builds work smoothly
ARG GRADLE_SHA256=b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b
RUN curl -fsSL https://services.gradle.org/distributions/gradle-9.9.4-bin.zip -o /tmp/gradle.zip \
    && echo "${GRADLE_SHA256}  /tmp/gradle.zip" | sha256sum -c - \
    && unzip -q /tmp/gradle.zip -d /opt \
    && mv /opt/gradle-9.9.4 /opt/gradle \
    && rm /tmp/gradle.zip

RUN (userdel -r ubuntu 2>/dev/null || true) \
    && (groupdel ubuntu 2>/dev/null || true) \
    && groupadd --gid 1000 android \
    && useradd --uid 1000 --gid 1000 --create-home --shell /bin/bash android \
    && mkdir -p /home/android/.android /gradle-cache /app/android \
    && chown -R android:android /home/android /gradle-cache /app /opt/android-sdk

USER android
WORKDIR /app/android

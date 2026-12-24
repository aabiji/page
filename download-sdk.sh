#!/bin/bash

# 1. Install JDK 17 (required by sdkmanager) and unzip
sudo apt update && sudo apt install -y openjdk-17-jdk-headless unzip wget

# 2. Download and unpack the CLI tools into the standard SDK root
mkdir -p ~/Android/Sdk/cmdline-tools
cd ~/Android/Sdk/cmdline-tools
wget https://dl.google.com/android/repository/commandlinetools-linux-15859902_latest.zip -O cmdline-tools.zip
unzip cmdline-tools.zip && rm cmdline-tools.zip
mv cmdline-tools latest

# 3. Set environment variables
echo 'export ANDROID_HOME=$HOME/Android/Sdk' >> ~/.bashrc
echo 'export PATH=$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH' >> ~/.bashrc
source ~/.bashrc

# 4. Download the actual Android SDK packages (API 36, build tools, adb)
yes | sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"

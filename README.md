# VIERA CLOUD 0.1
Android game-streaming client based on Moonlight Android v12.1 (GPL-3.0). Windows companion uses the official Sunshine host (separate install). No relay, cloud GPU or subscription.

## Android
Run bash build-render.sh on a Linux build host with internet. It clones the pinned upstream tag and recursive submodules, applies branding, compiles a non-root APK, verifies it and packages complete corresponding source. Upstream credits and GPL license are preserved. Android Studio: open the generated source directory and assembleNonRootDebug. App ID com.vieraguti.cloud.debug.
## Windows
Extract VieraCloud-Windows.zip. Run VieraCloud.cmd. The panel can install Sunshine using winget, open its local configuration, display local IPv4, and open the official Tailscale installer page. Sunshine does the actual capture and gamepad handling. No firewall bypass or automatic port forwarding. Set your Sunshine credentials locally; pair using the PIN shown in Android.
## First test
Same Wi-Fi/LAN; PC wired if possible. Install Sunshine, set credentials, add Desktop/Steam, open Android, select the PC or add its IPv4 manually, accept the PIN in Sunshine. Start 720p60 or 1080p60 H.264 at 10–15 Mbps. Bluetooth DualSense or touch controls. PC must stay powered on. For WAN use a private VPN such as Tailscale, not public Sunshine admin ports. 
## Sources
https://github.com/moonlight-stream/moonlight-android/tree/v12.1
https://github.com/LizardByte/Sunshine
This is an independent modified client, not affiliated with Moonlight or Sunshine. The Windows panel is a PowerShell launcher, not a standalone host implementation. Actual streaming requires a Windows PC and Android device; build tests cannot substitute for end-to-end testing.

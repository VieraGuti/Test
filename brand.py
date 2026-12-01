from pathlib import Path
import sys
root=Path(sys.argv[1])
p=root/'app/build.gradle'
s=p.read_text()
s=s.replace('applicationId "com.limelight"','applicationId "com.vieraguti.cloud"').replace('applicationId "com.limelight.root"','applicationId "com.vieraguti.cloud.root"').replace('versionName "12.1"','versionName "0.1"').replace('versionCode = 314','versionCode = 1').replace('minSdk 16','minSdk 21').replace('"Moonlight (Debug)"','"VIERA CLOUD"').replace('"Moonlight (Root Debug)"','"VIERA CLOUD Root"').replace('"Moonlight"','"VIERA CLOUD"').replace('"Moonlight (Root)"','"VIERA CLOUD Root"').replace('minifyEnabled true','minifyEnabled false')
# ARM64 only for first release (Vivo and Redmi); full upstream source remains included.
s=s.replace("ndk.debugSymbolLevel = 'FULL'", "ndk.debugSymbolLevel = 'FULL'\n        ndk { abiFilters 'arm64-v8a' }")
p.write_text(s)
res=root/'app/src/main/res'
icon=res/'drawable/viera_cloud_logo.xml'
icon.write_text('<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="96dp" android:height="96dp" android:viewportWidth="96" android:viewportHeight="96"><path android:fillColor="#11121A" android:pathData="M0,0H96V96H0Z"/><path android:fillColor="#A78BFA" android:pathData="M15,27H33L48,58L63,27H81L48,79Z"/><path android:fillColor="#E7E1FF" android:pathData="M38,24H58L48,45Z"/></vector>')
p=root/'app/src/main/AndroidManifest.xml'
s=p.read_text().replace('android:icon="@mipmap/ic_launcher"','android:icon="@drawable/viera_cloud_logo"').replace('android:allowBackup="true"','android:allowBackup="false"')
p.write_text(s)
for p in res.glob('values*/styles.xml'):
 s=p.read_text()
 if 'parent="android:Theme.Material"' in s:
  s=s.replace('parent="android:Theme.Material">','parent="android:Theme.Material">\n        <item name="android:colorAccent">#A78BFA</item>\n        <item name="android:windowBackground">#11121A</item>').replace('#212121','#11121A')
  p.write_text(s)
for p in res.glob('layout*/activity_pc_view.xml'):
 s=p.read_text()
 if 'android:id="@+id/settingsButton"' not in s: continue
 s=s.replace('tools:context=".PcView" >','tools:context=".PcView" android:background="#11121A">')
 # Add header at top; preserve original IDs and streaming logic.
 header='''<LinearLayout android:id="@+id/vieraHeader" android:layout_width="match_parent" android:layout_height="wrap_content" android:orientation="vertical" android:padding="18dp" android:layout_alignParentTop="true">
 <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="VIERA CLOUD" android:textSize="26sp" android:textStyle="bold" android:textColor="#E7E1FF"/>
 <TextView android:layout_width="wrap_content" android:layout_height="wrap_content" android:text="REMOTE PLAY  /  GAMING PC" android:textSize="12sp" android:textColor="#A78BFA" android:letterSpacing="0.08"/>
 </LinearLayout>'''
 s=s.replace('<RelativeLayout\n        android:id="@+id/pcFragmentContainer"',header+'\n    <RelativeLayout\n        android:id="@+id/pcFragmentContainer"',1)
 if '@+id/vieraHeader' in s:
  # Only change the three toolbar buttons, not header itself.
  i=s.index('<ImageButton')
  s=s[:i]+s[i:].replace('android:layout_alignParentTop="true"','android:layout_below="@id/vieraHeader"')
  p.write_text(s)
print('Branding applied: VIERA CLOUD, separate app ID, ARM64, purple theme and header.')

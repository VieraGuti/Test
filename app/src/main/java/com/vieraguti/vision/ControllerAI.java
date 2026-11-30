package com.vieraguti.vision;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Rect;
import android.os.SystemClock;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.face.*;
import java.util.concurrent.atomic.AtomicBoolean;
final class ControllerAI {
 interface Listener {void count(int count,boolean arrival,float nearest,int raw,float largest);void error();}
 private final FaceDetector model=FaceDetection.getClient(new FaceDetectorOptions.Builder().setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).setMinFaceSize(0.06f).build());
 private final AtomicBoolean busy=new AtomicBoolean();
 private final Listener listener;private final SharedPreferences pref;
 private volatile long next=0,lastSeen=0;
 private volatile int streak=0;private volatile boolean closed=false;
 ControllerAI(Context c,Listener l){pref=Link.prefs(c);listener=l;}
 boolean ready(){return !closed&&!busy.get()&&SystemClock.elapsedRealtime()>=next;}
 void reset(){streak=0;lastSeen=0;}
 void inspect(byte[] jpeg,int angle){if(!ready()||!busy.compareAndSet(false,true))return;boolean eco=pref.getBoolean("eco_ai",true);next=SystemClock.elapsedRealtime()+(ViewerService.visible?(eco?850:500):(eco?2000:1000));
 try{Bitmap bitmap=BitmapFactory.decodeByteArray(jpeg,0,jpeg.length);if(bitmap==null)throw new IllegalArgumentException("Invalid frame");
 int width=angle%180==0?bitmap.getWidth():bitmap.getHeight();
 model.process(InputImage.fromBitmap(bitmap,angle)).addOnSuccessListener(faces->{if(closed)return;int n=0;float largest=0,nearest=Float.POSITIVE_INFINITY;float calibration=pref.getFloat("calibration",0f);int max=pref.getInt("range_m",3),zone=pref.getInt("zone_percent",100);float margin=(100-zone)/200f;
 for(Face f:faces){Rect b=f.getBoundingBox();float fraction=(float)b.width()/width;largest=Math.max(largest,fraction);float center=(float)b.centerX()/width;float distance=calibration>0?calibration/Math.max(.001f,fraction):Float.NaN;if(center<margin||center>1-margin||fraction<.075f||(calibration>0&&distance>max))continue;n++;if(calibration>0)nearest=Math.min(nearest,distance);}
 long t=SystemClock.elapsedRealtime();boolean arrival=false;if(n>0){streak++;if(streak==2&&(lastSeen==0||t-lastSeen>10000))arrival=true;if(streak>=2)lastSeen=t;}else streak=0;listener.count(n,arrival,Float.isInfinite(nearest)?Float.NaN:nearest,faces.size(),largest);
 }).addOnFailureListener(e->{if(!closed)listener.error();}).addOnCompleteListener(t->{bitmap.recycle();busy.set(false);});
 }catch(Exception e){busy.set(false);if(!closed)listener.error();}}
 void close(){closed=true;model.close();}
}

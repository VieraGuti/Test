package com.vieraguti.vision;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.SystemClock;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.face.FaceDetection;
import com.google.mlkit.vision.face.FaceDetector;
import com.google.mlkit.vision.face.FaceDetectorOptions;
import java.util.concurrent.atomic.AtomicBoolean;

final class ControllerAI {
 interface Listener {void count(int count,boolean arrival);void error();}
 private final FaceDetector model=FaceDetection.getClient(new FaceDetectorOptions.Builder().setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).setMinFaceSize(0.10f).build());
 private final AtomicBoolean busy=new AtomicBoolean();
 private final Listener listener;
 private long next=0,lastSeen=0;
 private int streak=0;
 private volatile boolean closed=false;
 ControllerAI(Listener l){listener=l;}
 boolean ready(){return !closed&&!busy.get()&&SystemClock.elapsedRealtime()>=next;}
 void reset(){streak=0;lastSeen=0;}
 void inspect(byte[] jpeg,int angle){if(!ready()||!busy.compareAndSet(false,true))return;next=SystemClock.elapsedRealtime()+500;
 try{Bitmap bitmap=BitmapFactory.decodeByteArray(jpeg,0,jpeg.length);if(bitmap==null)throw new IllegalArgumentException("Invalid frame");
 model.process(InputImage.fromBitmap(bitmap,angle)).addOnSuccessListener(faces->{if(closed)return;int n=faces.size();long t=SystemClock.elapsedRealtime();boolean arrival=false;if(n>0){streak++;if(streak==2&&(lastSeen==0||t-lastSeen>6000))arrival=true;if(streak>=2)lastSeen=t;}else streak=0;listener.count(n,arrival);}).addOnFailureListener(e->{if(!closed)listener.error();}).addOnCompleteListener(t->{bitmap.recycle();busy.set(false);});
 }catch(Exception e){busy.set(false);if(!closed)listener.error();}}
 void close(){closed=true;model.close();}
}

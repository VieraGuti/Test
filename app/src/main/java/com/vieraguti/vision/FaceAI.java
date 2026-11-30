package com.vieraguti.vision;
import android.os.SystemClock;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.face.*;
import java.util.concurrent.atomic.AtomicBoolean;
final class FaceAI {
 private final FaceDetector model=FaceDetection.getClient(new FaceDetectorOptions.Builder().setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).setMinFaceSize(0.15f).build());
 private final AtomicBoolean busy=new AtomicBoolean();private long next=0,lastSeen=0;private int streak=0;private volatile boolean closed=false;
 void inspect(byte[] bytes,int w,int h,int angle){long now=SystemClock.elapsedRealtime();if(closed||now<next||!busy.compareAndSet(false,true))return;next=now+850;
 try{model.process(InputImage.fromByteArray(bytes,w,h,angle,InputImage.IMAGE_FORMAT_NV21)).addOnSuccessListener(faces->{if(closed||!CameraService.aiEnabled)return;long t=SystemClock.elapsedRealtime();int n=faces.size();CameraService.faceCount=n;CameraService.aiStatus=n==0?"IA activa · sin rostros":"IA activa · rostros: "+n;if(n>0){streak++;if(streak==2&&(lastSeen==0||t-lastSeen>6000))CameraService.faceTime=System.currentTimeMillis();if(streak>=2)lastSeen=t;}else streak=0;}).addOnFailureListener(e->{if(!closed)CameraService.aiStatus="IA · error de detección";}).addOnCompleteListener(t->busy.set(false));}catch(Exception e){busy.set(false);CameraService.aiStatus="IA · error de imagen";}}
 void close(){closed=true;model.close();}
}

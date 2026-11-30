package com.vieraguti.vision;
import android.content.Context;import android.content.SharedPreferences;import android.graphics.*;import java.net.*;import java.io.*;import java.nio.ByteBuffer;import java.security.*;import javax.crypto.*;import javax.crypto.spec.*;
final class Link {
 static final String BASE="https://viera-vision-ai-tt.onrender.com";static final SecureRandom rng=new SecureRandom();
 static String hex(byte[] b){StringBuilder s=new StringBuilder();for(byte x:b)s.append(String.format(java.util.Locale.US,"%02x",x&255));return s.toString();}
 static byte[] unhex(String s){byte[] b=new byte[s.length()/2];for(int i=0;i<b.length;i++)b[i]=(byte)Integer.parseInt(s.substring(i*2,i*2+2),16);return b;}
 static String secret(){byte[] b=new byte[32];rng.nextBytes(b);return hex(b);}
 static String hash(String x)throws Exception{return hex(MessageDigest.getInstance("SHA-256").digest(x.getBytes("UTF-8")));}
 static SharedPreferences prefs(Context c){return c.getSharedPreferences("private_link",0);}
 static String[] camera(Context c)throws Exception{SharedPreferences p=prefs(c);String w=p.getString("writer","");if(w.isEmpty()){w=secret();p.edit().putString("writer",w).putString("reader",secret()).putString("key",secret()).commit();}return new String[]{hash(w).substring(0,32),w,p.getString("reader",""),p.getString("key","")};}
 static String pairing(Context c)throws Exception{String[] a=camera(c);return "VV1:"+a[0]+":"+a[2]+":"+a[3];}
 static String[] parse(String code){String[] a=code.trim().split(":");if(a.length!=4||!a[0].equals("VV1")||!a[1].matches("[a-f0-9]{32}")||!a[2].matches("[a-f0-9]{64}")||!a[3].matches("[a-f0-9]{64}"))throw new IllegalArgumentException("Código inválido");return a;}
 static byte[] crypt(boolean encrypt,String key,byte[] input)throws Exception{Cipher c=Cipher.getInstance("AES/GCM/NoPadding");byte[] iv=new byte[12];if(encrypt)rng.nextBytes(iv);else{if(input.length<29)throw new IOException("frame");System.arraycopy(input,0,iv,0,12);}c.init(encrypt?Cipher.ENCRYPT_MODE:Cipher.DECRYPT_MODE,new SecretKeySpec(unhex(key),"AES"),new GCMParameterSpec(128,iv));if(!encrypt)return c.doFinal(input,12,input.length-12);byte[] body=c.doFinal(input);return ByteBuffer.allocate(12+body.length).put(iv).put(body).array();}
 static HttpURLConnection connect(String room,String token,String method)throws Exception{return connectPath(room,token,method,"frame");}
 static HttpURLConnection connectPath(String room,String token,String method,String endpoint)throws Exception{HttpURLConnection c=(HttpURLConnection)new URL(BASE+"/v1/room/"+room+"/"+endpoint).openConnection();c.setRequestMethod(method);c.setInstanceFollowRedirects(false);c.setConnectTimeout(6000);c.setReadTimeout(endpoint.equals("stream")?18000:6000);c.setRequestProperty("Authorization","Bearer "+token);c.setRequestProperty("Cache-Control","no-store");return c;}
 static byte[] read(InputStream in)throws IOException{try(InputStream x=in;ByteArrayOutputStream o=new ByteArrayOutputStream()){byte[] b=new byte[8192];int n;while((n=x.read(b))!=-1){if(o.size()+n>220000)throw new IOException("frame too big");o.write(b,0,n);}return o.toByteArray();}}
 static Bitmap rotate(byte[] jpeg,int angle){Bitmap b=BitmapFactory.decodeByteArray(jpeg,0,jpeg.length);if(b==null||angle==0)return b;Matrix m=new Matrix();m.postRotate(angle);Bitmap out=Bitmap.createBitmap(b,0,0,b.getWidth(),b.getHeight(),m,true);if(out!=b)b.recycle();return out;}
}

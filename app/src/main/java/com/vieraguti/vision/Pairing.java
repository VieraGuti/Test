package com.vieraguti.vision;
import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import java.net.HttpURLConnection;
import java.net.URL;
import java.io.OutputStream;
import java.security.*;
import java.security.spec.*;
import javax.crypto.Cipher;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;

final class Pairing {
 static final String ALIAS="vision.controller.v1";
 static KeyStore store() throws Exception {KeyStore k=KeyStore.getInstance("AndroidKeyStore");k.load(null);return k;}
 static synchronized PublicKey publicKey() throws Exception {KeyStore k=store();if(!k.containsAlias(ALIAS)){KeyPairGenerator g=KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA,"AndroidKeyStore");g.initialize(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_DECRYPT).setKeySize(2048).setDigests(KeyProperties.DIGEST_SHA256,KeyProperties.DIGEST_SHA1).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP).build());g.generateKeyPair();k=store();}return k.getCertificate(ALIAS).getPublicKey();}
 static String publicText()throws Exception{return Base64.encodeToString(publicKey().getEncoded(),Base64.NO_WRAP);}
 static OAEPParameterSpec params(){return new OAEPParameterSpec("SHA-256","MGF1",MGF1ParameterSpec.SHA1,PSource.PSpecified.DEFAULT);}
 static String encrypt(String publicText,String message)throws Exception{PublicKey key=KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(Base64.decode(publicText,Base64.DEFAULT)));Cipher c=Cipher.getInstance("RSA/ECB/OAEPPadding");c.init(Cipher.ENCRYPT_MODE,key,params());return Base64.encodeToString(c.doFinal(message.getBytes("UTF-8")),Base64.NO_WRAP);}
 static String decrypt(String encrypted)throws Exception{KeyStore k=store();PrivateKey key=(PrivateKey)k.getKey(ALIAS,null);if(key==null)throw new GeneralSecurityException("Missing device key");Cipher c=Cipher.getInstance("RSA/ECB/OAEPWithSHA-256AndMGF1Padding");c.init(Cipher.DECRYPT_MODE,key,params());return new String(c.doFinal(Base64.decode(encrypted,Base64.DEFAULT)),"UTF-8");}
 static String saved(Context c)throws Exception{String code=decrypt(Link.prefs(c).getString("device_pair",""));Link.parse(code);return code;}
 static boolean linked(Context c){try{saved(c);return true;}catch(Exception e){return false;}}
 static JSONObject call(String action,JSONObject body,String writer)throws Exception{HttpURLConnection con=(HttpURLConnection)new URL(Link.BASE+"/v1/pair/"+action).openConnection();try{con.setConnectTimeout(6000);con.setReadTimeout(6000);con.setInstanceFollowRedirects(false);con.setRequestMethod("POST");con.setDoOutput(true);con.setRequestProperty("Content-Type","application/json");if(writer!=null)con.setRequestProperty("Authorization","Bearer "+writer);byte[] bytes=body.toString().getBytes("UTF-8");con.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=con.getOutputStream()){out.write(bytes);}int status=con.getResponseCode();JSONObject result=new JSONObject(new String(Link.read(status>=400?con.getErrorStream():con.getInputStream()),"UTF-8"));if(status>=400)throw new java.io.IOException(result.optString("error","Error "+status));return result;}finally{con.disconnect();}}
 static String[] fresh()throws Exception{String writer=Link.secret();return new String[]{Link.hash(writer).substring(0,32),writer,Link.secret(),Link.secret()};}
 static String code(String[] a){return "VV1:"+a[0]+":"+a[2]+":"+a[3];}
 static void installCamera(Context c,String[] a){Link.prefs(c).edit().putString("writer",a[1]).putString("reader",a[2]).putString("key",a[3]).putBoolean("controller_approved",true).commit();}
 static void revoke(Context c){Link.prefs(c).edit().remove("writer").remove("reader").remove("key").remove("controller_approved").commit();}
}

package com.vieraguti.vision;
import android.content.Context;
import android.content.SharedPreferences;
import org.json.*;
import java.util.*;
import java.net.*;
import java.io.*;
final class ArrivalLinks {
 static String key(String name){return ProfileStore.key(name,"arrival_token");}
 static String token(Context c,String name){return Link.prefs(c).getString(key(name),"");}
 static synchronized String create(Context c,String name){String t=token(c,name);if(t.isEmpty()){t=Link.secret();Link.prefs(c).edit().putString(key(name),t).commit();}return Link.BASE+"/arrival#"+t;}
 static void revoke(Context c,String name){Link.prefs(c).edit().remove(key(name)).commit();}
 static Map<String,String> mapping(Context c)throws Exception{SharedPreferences p=Link.prefs(c);Map<String,String> result=new HashMap<>();for(String name:new HashSet<>(p.getStringSet("roster",new HashSet<String>()))){String t=token(c,name);if(!t.isEmpty())result.put(Link.hash(t),name);}return result;}
 static JSONArray sync(Context c,String[] link,Map<String,String> mapping,Set<String> ack)throws Exception{JSONObject body=new JSONObject().put("room",link[1]).put("tokens",new JSONArray(mapping.keySet())).put("ack",new JSONArray(ack));HttpURLConnection con=(HttpURLConnection)new URL(Link.BASE+"/v1/arrival/sync").openConnection();try{con.setConnectTimeout(5000);con.setReadTimeout(5000);con.setRequestMethod("POST");con.setInstanceFollowRedirects(false);con.setRequestProperty("Authorization","Bearer "+link[2]);con.setRequestProperty("Content-Type","application/json");con.setDoOutput(true);byte[] bytes=body.toString().getBytes("UTF-8");con.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=con.getOutputStream()){out.write(bytes);}if(con.getResponseCode()!=200)throw new IOException("Monitor desconectado");return new JSONObject(new String(Link.read(con.getInputStream()),"UTF-8")).getJSONArray("events");}finally{con.disconnect();}}
}

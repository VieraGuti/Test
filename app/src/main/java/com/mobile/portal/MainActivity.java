package com.mobile.portal;
import android.app.Activity;import android.os.Bundle;import android.content.Intent;import android.net.Uri;import android.graphics.Color;import android.view.View;import android.webkit.*;import android.widget.*;
public class MainActivity extends Activity {
 WebView web; TextView status; ProgressBar progress;
 @Override public void onCreate(Bundle b){super.onCreate(b);getWindow().setStatusBarColor(Color.rgb(20,20,20));getWindow().setNavigationBarColor(Color.rgb(20,20,20));
 LinearLayout root=new LinearLayout(this);root.setOrientation(1);root.setBackgroundColor(Color.rgb(20,20,20));setContentView(root);
 TextView title=new TextView(this);title.setText(getString(R.string.app_name));title.setTextSize(22);title.setTextColor(Color.WHITE);title.setPadding(24,18,24,18);root.addView(title);
 progress=new ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);root.addView(progress,new LinearLayout.LayoutParams(-1,6));status=new TextView(this);status.setTextColor(Color.WHITE);status.setPadding(20,12,20,12);status.setVisibility(View.GONE);root.addView(status);
 web=new WebView(this);root.addView(web,new LinearLayout.LayoutParams(-1,0,1));WebSettings s=web.getSettings();s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);s.setAllowFileAccess(false);s.setAllowContentAccess(false);s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);CookieManager.getInstance().setAcceptCookie(true);
 web.setWebChromeClient(new WebChromeClient(){public void onProgressChanged(WebView v,int p){progress.setProgress(p);progress.setVisibility(p==100?View.GONE:View.VISIBLE);}});
 web.setWebViewClient(new WebViewClient(){public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){Uri u=r.getUrl();if("https".equals(u.getScheme())&&Uri.parse(BuildConfig.HOME).getHost().equalsIgnoreCase(u.getHost()))return false;if("https".equals(u.getScheme())){try{startActivity(new Intent(Intent.ACTION_VIEW,u));}catch(Exception e){status.setText("No hay navegador disponible");status.setVisibility(View.VISIBLE);}}return true;}public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError e){if(r.isForMainFrame()){status.setText("No se pudo conectar. Pulsa Recargar para reintentar.");status.setVisibility(View.VISIBLE);}}});
 LinearLayout nav=new LinearLayout(this);root.addView(nav);button(nav,"Inicio",()->load());button(nav,"Atrás",()->{if(web.canGoBack())web.goBack();});button(nav,"Recargar",()->{status.setVisibility(View.GONE);web.reload();});button(nav,"Web",()->startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(BuildConfig.HOME))));load();}
 void button(LinearLayout row,String text,Runnable action){Button b=new Button(this);b.setText(text);b.setAllCaps(false);row.addView(b,new LinearLayout.LayoutParams(0,-2,1));b.setOnClickListener(v->action.run());}
 void load(){status.setVisibility(View.GONE);web.loadUrl(BuildConfig.HOME);} @Override public void onBackPressed(){if(web.canGoBack())web.goBack();else super.onBackPressed();}
}

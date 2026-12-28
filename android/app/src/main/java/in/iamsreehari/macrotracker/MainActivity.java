package in.iamsreehari.macrotracker;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import in.iamsreehari.macrotracker.widget.MiloWidgetPlugin;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The home screen widgets' bridge (see widget/), before the bridge starts
        registerPlugin(MiloWidgetPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

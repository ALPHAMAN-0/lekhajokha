package io.github.alphaman0.lekhajokha;

import android.graphics.Color;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // The same on every Android version: the page is drawn behind see-through system bars.
        // Both bars are styled as dark, because their icons are light (SystemBars in capacitor.config.ts).
        // Where Android still draws a navigation bar of its own, it gets a veil of the cover's indigo.
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.argb(0x80, 0x16, 0x1b, 0x47)));
    }
}

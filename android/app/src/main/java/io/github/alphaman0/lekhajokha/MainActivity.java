package io.github.alphaman0.lekhajokha;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // The same on every Android version: the page is drawn behind see-through system bars.
        EdgeToEdge.enable(this);
    }
}

package studio.efface.facepass

import android.app.Activity
import android.app.role.RoleManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings

/** Android can restore the kiosk after a package replacement only on a dedicated terminal. */
internal class KioskLauncher(context: Context) {
    private val roles=context.getSystemService(RoleManager::class.java)
    private val alias=ComponentName(context, "studio.efface.facepass.KioskHome")
    val supported get() = roles?.isRoleAvailable(RoleManager.ROLE_HOME)==true
    val dedicated get() = supported && roles?.isRoleHeld(RoleManager.ROLE_HOME)==true

    fun configure(owner:Activity) {
        check(supported)
        if (!dedicated) {
            // The administrator explicitly requested the system chooser.
            owner.packageManager.setComponentEnabledSetting(alias, PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP)
        }
        owner.startActivity(Intent(Settings.ACTION_HOME_SETTINGS))
    }
}

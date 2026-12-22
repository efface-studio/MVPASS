package studio.efface.facepass

import org.json.JSONObject

fun JSONObject.profile(): Profile {
    val points = getJSONArray("points")
    return Profile(
        getString("version"), getString("embedding_hash"), getString("pad_hash"),
        getDouble("similarity"), getDouble("margin"), getDouble("pad_min"), getDouble("consistency"),
        getInt("frames"), getLong("min_span_ms"), getLong("max_gap_ms"), getDouble("max_drift"),
        getDouble("min_face"), getDouble("max_face"), getDouble("max_offset"),
        getDouble("min_luma"), getDouble("max_luma"), getDouble("min_sharpness"), getDouble("max_residual"),
        getDouble("front_yaw"), getDouble("side_yaw"), getInt("max_people"),
        List(points.length()) { points.getJSONObject(it).run { Point(getDouble("x"), getDouble("y")) } }
    )
}

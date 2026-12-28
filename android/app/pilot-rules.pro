# Native ONNX Runtime looks up Java tensor wrappers by their original names.
-keep class ai.onnxruntime.** { *; }

# The Java graph bridge includes native-only fields, constructors and callbacks
# (ProtoUtil$SerializedMessage.typeName, PacketListCallback, MediaPipeException).
# The AAR rules cover Tasks callbacks but not these graph bindings.
-keep class com.google.mediapipe.framework.ProtoUtil$SerializedMessage { *; }
-keep class com.google.mediapipe.framework.Packet { *; }
-keep class com.google.mediapipe.framework.MediaPipeException { *; }
-keep interface com.google.mediapipe.framework.PacketListCallback { *; }
-keep interface com.google.mediapipe.framework.PacketCallback { *; }

# The Tasks SDK looks up protobuf-lite message fields (including SystemInfo.platform_)
# by their original names at runtime. Keep fields on reachable message types only.
-keepclassmembers class * extends com.google.protobuf.GeneratedMessageLite {
    <fields>;
}

# Flogger 0.6 discovers the logging class from the caller stack during Graph startup.
# The caller finder skips exactly one frame. Both methods need to stay on the stack.
-keep class com.google.common.flogger.FluentLogger {
    public static com.google.common.flogger.FluentLogger forEnclosingClass();
}
-keep,allowobfuscation class com.google.common.flogger.backend.system.StackBasedCallerFinder {
    public java.lang.String findLoggingClass(java.lang.Class);
    public com.google.common.flogger.LogSite findLogSite(java.lang.Class, int);
}

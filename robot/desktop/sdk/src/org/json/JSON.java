package org.json;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;

import java.util.Map;

/** Shared helpers for the desktop {@code org.json} stand-ins: Gson parses, these classes hold plain values. */
final class JSON {
    private JSON() { }

    static Object parse(String text) throws JSONException {
        try {
            return wrap(new JsonParser().parse(text));
        } catch (RuntimeException e) {
            throw new JSONException("could not parse JSON: " + e.getMessage(), e);
        }
    }

    static Object wrap(JsonElement e) {
        if (e == null || e.isJsonNull()) return JSONObject.NULL;
        if (e.isJsonObject()) {
            JSONObject o = new JSONObject();
            for (Map.Entry<String, JsonElement> en : ((JsonObject) e).entrySet()) o.putRaw(en.getKey(), wrap(en.getValue()));
            return o;
        }
        if (e.isJsonArray()) {
            JSONArray a = new JSONArray();
            for (JsonElement x : (JsonArray) e) a.put(wrap(x));
            return a;
        }
        JsonPrimitive p = (JsonPrimitive) e;
        if (p.isBoolean()) return p.getAsBoolean();
        if (p.isNumber()) {
            String s = p.getAsString();
            try {
                if (s.indexOf('.') < 0 && s.indexOf('e') < 0 && s.indexOf('E') < 0) {
                    long l = Long.parseLong(s);
                    return l >= Integer.MIN_VALUE && l <= Integer.MAX_VALUE ? (Object) (int) l : (Object) l;
                }
            } catch (NumberFormatException ignored) {
                // falls through to double
            }
            return p.getAsDouble();
        }
        return p.getAsString();
    }

    /** Wraps collections, maps, and arrays the way Android's {@code JSONObject.wrap} does. */
    static Object wrapJava(Object o) {
        if (o == null) return JSONObject.NULL;
        if (o instanceof JSONObject || o instanceof JSONArray || o == JSONObject.NULL) return o;
        if (o instanceof java.util.Collection) return new JSONArray((java.util.Collection<?>) o);
        if (o.getClass().isArray()) {
            try { return new JSONArray(o); } catch (JSONException e) { return JSONObject.NULL; }
        }
        if (o instanceof Map) {
            JSONObject j = new JSONObject();
            for (Map.Entry<?, ?> en : ((Map<?, ?>) o).entrySet()) j.putRaw(String.valueOf(en.getKey()), wrapJava(en.getValue()));
            return j;
        }
        return o;
    }

    static Double toDouble(Object v) {
        if (v instanceof Number) return ((Number) v).doubleValue();
        if (v instanceof String) try { return Double.valueOf((String) v); } catch (NumberFormatException ignored) { }
        return null;
    }

    static Integer toInteger(Object v) {
        if (v instanceof Number) return ((Number) v).intValue();
        if (v instanceof String) try { return (int) Double.parseDouble((String) v); } catch (NumberFormatException ignored) { }
        return null;
    }

    static Long toLong(Object v) {
        if (v instanceof Number) return ((Number) v).longValue();
        if (v instanceof String) try { return (long) Double.parseDouble((String) v); } catch (NumberFormatException ignored) { }
        return null;
    }

    static Boolean toBoolean(Object v) {
        if (v instanceof Boolean) return (Boolean) v;
        if ("true".equalsIgnoreCase(String.valueOf(v))) return true;
        if ("false".equalsIgnoreCase(String.valueOf(v))) return false;
        return null;
    }

    static String toString(Object v) {
        return v == null || v == JSONObject.NULL ? null : String.valueOf(v);
    }

    static void write(StringBuilder b, Object v) {
        if (v == null || v == JSONObject.NULL) {
            b.append("null");
        } else if (v instanceof JSONObject || v instanceof JSONArray || v instanceof Boolean) {
            b.append(v);
        } else if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            if (d == Math.rint(d) && !(v instanceof Float || v instanceof Double) || (d == (long) d && Math.abs(d) < 1e15)) {
                b.append((long) d);
            } else {
                b.append(v);
            }
        } else {
            quote(b, String.valueOf(v));
        }
    }

    static void quote(StringBuilder b, String s) {
        b.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '/': b.append("\\/"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                case '\b': b.append("\\b"); break;
                case '\f': b.append("\\f"); break;
                default:
                    if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        b.append('"');
    }
}

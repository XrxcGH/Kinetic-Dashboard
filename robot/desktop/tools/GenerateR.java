import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Generates the Android R classes that FIRST's SDK classes read at run time (for example
 * {@code com.qualcomm.robotcore.R.string.defaultOpModeName}), from each library AAR's {@code R.txt} and manifest
 * package. A robot gets these from the app's build; the desktop SDK's own build and tests get them from here. The
 * simulator itself uses the team project's R.jar instead.
 *
 * <p>Like a non-namespaced app build, one resource name has one id in every package, and the app package
 * ({@code com.qualcomm.ftcrobotcontroller}) holds them all. Ids are assigned in sorted order, so the output is the same on
 * every run. Fields are not final, as in a library's R class, so nothing compiled against them inlines an id.
 *
 * <p>Run by robot/desktop/build.ps1 and build.sh with JDK 11 or newer: {@code java GenerateR.java <out folder> <aar>...}.
 * The output goes to robot/desktop/out, which git ignores.
 */
public final class GenerateR {
    private static final String APP_PACKAGE = "com.qualcomm.ftcrobotcontroller";
    private static final Pattern LINE = Pattern.compile("^(int|int\\[\\])\\s+(\\w+)\\s+(\\w+)\\s+(.*)$");
    private static final Pattern PACKAGE = Pattern.compile("\\bpackage\\s*=\\s*\"([\\w.]+)\"");

    private GenerateR() { }

    /** One R.txt line: a type ("string"), a name, and for a styleable array its length. */
    private static final class Entry {
        final boolean array;
        final String type;
        final String name;
        final String value; // the R.txt value: an index for styleable ints, ignored otherwise
        final int length;

        Entry(boolean array, String type, String name, String value, int length) {
            this.array = array;
            this.type = type;
            this.name = name;
            this.value = value;
            this.length = length;
        }
    }

    public static void main(String[] args) throws IOException {
        if (args.length < 2) {
            System.err.println("usage: java GenerateR.java <out folder> <aar>...");
            System.exit(2);
        }
        Path out = Paths.get(args[0]);
        Map<String, Map<String, Entry>> byPackage = new TreeMap<>();
        for (int i = 1; i < args.length; i++) {
            try (ZipFile z = new ZipFile(args[i])) {
                String manifest = read(z, "AndroidManifest.xml");
                String rtxt = read(z, "R.txt");
                if (manifest == null || rtxt == null) continue; // a plain-Java AAR has no resources
                Matcher m = PACKAGE.matcher(manifest);
                if (!m.find()) throw new IOException(args[i] + ": AndroidManifest.xml names no package");
                Map<String, Entry> entries = byPackage.computeIfAbsent(m.group(1), k -> new LinkedHashMap<>());
                for (String line : rtxt.split("\r?\n")) {
                    Matcher l = LINE.matcher(line.trim());
                    if (!l.matches()) continue;
                    boolean array = l.group(1).equals("int[]");
                    int length = 0;
                    if (array) {
                        String body = l.group(4).replaceAll("[{}\\s]", "");
                        length = body.isEmpty() ? 0 : body.split(",").length;
                    }
                    entries.putIfAbsent(l.group(2) + "/" + l.group(3),
                            new Entry(array, l.group(2), l.group(3), l.group(4).trim(), length));
                }
            }
        }
        // the app package holds every library's resources
        Map<String, Entry> app = new LinkedHashMap<>();
        for (Map<String, Entry> entries : byPackage.values()) {
            for (Map.Entry<String, Entry> e : entries.entrySet()) app.putIfAbsent(e.getKey(), e.getValue());
        }
        byPackage.put(APP_PACKAGE, app);

        // one id per type/name across all packages (styleable entries are indexes and arrays, not ids)
        TreeMap<String, TreeSet<String>> names = new TreeMap<>();
        for (Entry e : app.values()) {
            if (!e.type.equals("styleable")) names.computeIfAbsent(e.type, k -> new TreeSet<>()).add(e.name);
        }
        Map<String, Integer> ids = new LinkedHashMap<>();
        int typeIndex = 1;
        for (Map.Entry<String, TreeSet<String>> t : names.entrySet()) {
            int entry = 0;
            for (String n : t.getValue()) ids.put(t.getKey() + "/" + n, 0x7f000000 | (typeIndex << 16) | entry++);
            typeIndex++;
        }

        int classes = 0;
        for (Map.Entry<String, Map<String, Entry>> p : byPackage.entrySet()) {
            write(out, p.getKey(), p.getValue(), ids);
            classes++;
        }
        System.out.println("R classes: " + classes + " packages, " + ids.size() + " ids");
    }

    private static void write(Path out, String pkg, Map<String, Entry> entries, Map<String, Integer> ids) throws IOException {
        TreeMap<String, List<Entry>> byType = new TreeMap<>();
        for (Entry e : entries.values()) byType.computeIfAbsent(e.type, k -> new ArrayList<>()).add(e);
        StringBuilder b = new StringBuilder();
        b.append("// Generated by robot/desktop/tools/GenerateR.java from the library AARs' R.txt; do not edit.\n");
        b.append("package ").append(pkg).append(";\n\n");
        b.append("public final class R {\n    private R() { }\n");
        for (Map.Entry<String, List<Entry>> t : byType.entrySet()) {
            b.append("\n    public static final class ").append(t.getKey()).append(" {\n");
            b.append("        private ").append(t.getKey()).append("() { }\n");
            for (Entry e : t.getValue()) {
                b.append("        public static ");
                if (e.array) {
                    b.append("int[] ").append(e.name).append(" = { ").append(styleable(e, entries, ids)).append(" };\n");
                } else if (e.type.equals("styleable")) {
                    b.append("int ").append(e.name).append(" = ").append(Integer.decode(e.value)).append(";\n");
                } else {
                    b.append("int ").append(e.name).append(" = 0x")
                            .append(Integer.toHexString(ids.get(e.type + "/" + e.name))).append(";\n");
                }
            }
            b.append("    }\n");
        }
        b.append("}\n");
        Path file = out.resolve(pkg.replace('.', '/')).resolve("R.java");
        Files.createDirectories(file.getParent());
        Files.write(file, b.toString().getBytes(StandardCharsets.UTF_8));
    }

    /** A styleable array's attribute ids, from its {@code <array>_<attr>} index entries (0 where unknown). */
    private static String styleable(Entry array, Map<String, Entry> entries, Map<String, Integer> ids) {
        int[] values = new int[array.length];
        String prefix = "styleable/" + array.name + "_";
        for (Entry e : entries.values()) {
            String key = e.type + "/" + e.name;
            if (e.array || !key.startsWith(prefix)) continue;
            int index;
            try { index = Integer.decode(e.value); } catch (NumberFormatException x) { continue; }
            Integer id = ids.get("attr/" + key.substring(prefix.length()));
            if (index >= 0 && index < values.length && id != null) values[index] = id;
        }
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < values.length; i++) {
            if (i > 0) b.append(", ");
            b.append("0x").append(Integer.toHexString(values[i]));
        }
        return b.toString();
    }

    private static String read(ZipFile z, String name) throws IOException {
        ZipEntry e = z.getEntry(name);
        if (e == null) return null;
        try (InputStream in = z.getInputStream(e)) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
            return new String(b.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}

import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.resolve(process.env.ANDROID_PROJECT_DIR || path.join(rootDir, 'android'));
const templateJavaDir = path.join(rootDir, 'android-native', 'java', 'com', 'cliplens', 'ocr');
const templateXmlDir = path.join(rootDir, 'android-native', 'res', 'xml');
const targetJavaDir = path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'cliplens', 'ocr');
const targetXmlDir = path.join(androidDir, 'app', 'src', 'main', 'res', 'xml');
const stringsXmlPath = path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'strings.xml');
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const appBuildGradlePath = path.join(androidDir, 'app', 'build.gradle');

function copyNativeJavaSources() {
  if (!fs.existsSync(templateJavaDir)) {
    throw new Error(`Missing native Java templates at ${templateJavaDir}`);
  }
  fs.mkdirSync(targetJavaDir, { recursive: true });
  const files = fs.readdirSync(templateJavaDir).filter((file) => file.endsWith('.java'));
  for (const file of files) {
    const src = path.join(templateJavaDir, file);
    const dest = path.join(targetJavaDir, file);
    fs.copyFileSync(src, dest);
    console.log(`Copied native Java source: ${file}`);
  }
}

function copyNativeXmlResources() {
  if (!fs.existsSync(templateXmlDir)) {
    throw new Error(`Missing native XML templates at ${templateXmlDir}`);
  }
  fs.mkdirSync(targetXmlDir, { recursive: true });
  const files = fs.readdirSync(templateXmlDir).filter((file) => file.endsWith('.xml'));
  for (const file of files) {
    const src = path.join(templateXmlDir, file);
    const dest = path.join(targetXmlDir, file);
    fs.copyFileSync(src, dest);
    console.log(`Copied native XML resource: ${file}`);
  }
}

function patchStringsXml() {
  if (!fs.existsSync(stringsXmlPath)) {
    throw new Error(`Missing strings.xml at ${stringsXmlPath}`);
  }
  let xml = fs.readFileSync(stringsXmlPath, 'utf8');
  if (!xml.includes('cliplens_accessibility_description')) {
    if (!xml.includes('</resources>')) {
      throw new Error('Malformed strings.xml: missing </resources>');
    }
    const entry =
      '    <string name="cliplens_accessibility_description">Automatically starts ClipLens on-screen text extraction when your chosen apps open and turns it off when you leave or close them.</string>';
    xml = xml.replace('</resources>', `${entry}\n</resources>`);
    fs.writeFileSync(stringsXmlPath, xml, 'utf8');
    console.log('Patched strings.xml with accessibility service description.');
  }
}

function patchAndroidManifest() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing AndroidManifest.xml at ${manifestPath}`);
  }
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  const queriesSnippet = [
    '    <queries>',
    '        <intent>',
    '            <action android:name="android.intent.action.MAIN" />',
    '            <category android:name="android.intent.category.LAUNCHER" />',
    '        </intent>',
    '        <intent>',
    '            <action android:name="android.intent.action.MAIN" />',
    '            <category android:name="android.intent.category.HOME" />',
    '        </intent>',
    '    </queries>',
  ].join('\n');

  if (!manifest.includes('android.intent.category.HOME')) {
    if (manifest.includes('<queries>')) {
      const homeIntent = [
        '        <intent>',
        '            <action android:name="android.intent.action.MAIN" />',
        '            <category android:name="android.intent.category.HOME" />',
        '        </intent>',
      ].join('\n');
      manifest = manifest.replace('</queries>', `${homeIntent}\n    </queries>`);
    } else {
      if (!manifest.includes('<application')) {
        throw new Error('Malformed AndroidManifest.xml: missing <application');
      }
      manifest = manifest.replace('<application', `${queriesSnippet}\n\n    <application`);
    }
  }

  const requiredPermissions = [
    'android.permission.SYSTEM_ALERT_WINDOW',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
    'android.permission.POST_NOTIFICATIONS',
  ];

  const missingPermissions = requiredPermissions
    .filter((perm) => !manifest.includes(perm))
    .map((perm) => `    <uses-permission android:name="${perm}" />`);

  if (missingPermissions.length > 0) {
    if (!manifest.includes('</manifest>')) {
      throw new Error('Malformed AndroidManifest.xml: missing </manifest>');
    }
    manifest = manifest.replace(
      '</manifest>',
      `${missingPermissions.join('\n')}\n</manifest>`
    );
  }

  const metadataSnippet = [
    '        <meta-data',
    '            android:name="com.google.mlkit.vision.DEPENDENCIES"',
    '            android:value="ocr" />',
  ].join('\n');

  if (!manifest.includes('com.google.mlkit.vision.DEPENDENCIES')) {
    if (!manifest.includes('</application>')) {
      throw new Error('Malformed AndroidManifest.xml: missing </application>');
    }
    manifest = manifest.replace('</application>', `${metadataSnippet}\n    </application>`);
  }

  const captureServiceSnippet = [
    '        <service',
    '            android:name=".ScreenCaptureService"',
    '            android:enabled="true"',
    '            android:exported="false"',
    '            android:foregroundServiceType="mediaProjection" />',
  ].join('\n');

  if (!manifest.includes('.ScreenCaptureService')) {
    if (!manifest.includes('</application>')) {
      throw new Error('Malformed AndroidManifest.xml: missing </application>');
    }
    manifest = manifest.replace('</application>', `${captureServiceSnippet}\n    </application>`);
  }

  const watcherServiceSnippet = [
    '        <service',
    '            android:name=".ClipLensAppWatcherService"',
    '            android:label="ClipLens App Auto-Trigger"',
    '            android:permission="android.permission.BIND_ACCESSIBILITY_SERVICE"',
    '            android:exported="false">',
    '            <intent-filter>',
    '                <action android:name="android.accessibilityservice.AccessibilityService" />',
    '            </intent-filter>',
    '            <meta-data',
    '                android:name="android.accessibilityservice"',
    '                android:resource="@xml/cliplens_accessibility_config" />',
    '        </service>',
  ].join('\n');

  if (!manifest.includes('.ClipLensAppWatcherService')) {
    if (!manifest.includes('</application>')) {
      throw new Error('Malformed AndroidManifest.xml: missing </application>');
    }
    manifest = manifest.replace('</application>', `${watcherServiceSnippet}\n    </application>`);
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Patched AndroidManifest.xml with queries, MediaProjection service, App Watcher accessibility service, and ML Kit metadata.');
}

function patchVariablesGradle() {
  const variablesGradlePath = path.join(androidDir, 'variables.gradle');
  if (!fs.existsSync(variablesGradlePath)) {
    throw new Error(`Missing variables.gradle at ${variablesGradlePath}`);
  }
  let vars = fs.readFileSync(variablesGradlePath, 'utf8');
  vars = vars.replace(/minSdkVersion\s*=\s*(\d+)/, (_, current) => {
    const next = Math.max(24, Number(current));
    return `minSdkVersion = ${next}`;
  });
  fs.writeFileSync(variablesGradlePath, vars, 'utf8');
  console.log('Patched variables.gradle with minSdkVersion >= 24.');
}

function patchAppBuildGradle() {
  if (!fs.existsSync(appBuildGradlePath)) {
    throw new Error(`Missing app/build.gradle at ${appBuildGradlePath}`);
  }
  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');

  const versionCode = process.env.VERSION_CODE;
  const versionName = process.env.VERSION_NAME;
  if (versionCode) {
    gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  }
  if (versionName) {
    gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
  }

  if (!gradle.includes('useLegacyPackaging')) {
    const androidAnchor = /android\s*\{/;
    if (!androidAnchor.test(gradle)) {
      throw new Error('Malformed app/build.gradle: missing android block');
    }
    gradle = gradle.replace(
      androidAnchor,
      (match) =>
        `${match}\n    packaging {\n        jniLibs {\n            useLegacyPackaging = false\n        }\n    }`
    );
  }

  const mlkitDep = "implementation 'com.google.android.gms:play-services-mlkit-text-recognition:19.0.2'";
  if (!gradle.includes('play-services-mlkit-text-recognition')) {
    const depsAnchor = /dependencies\s*\{/;
    if (!depsAnchor.test(gradle)) {
      throw new Error('Malformed app/build.gradle: missing dependencies block');
    }
    gradle = gradle.replace(depsAnchor, (match) => `${match}\n    ${mlkitDep}`);
  }

  fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
  console.log('Patched app/build.gradle with Play Services ML Kit OCR 19.0.2, Android 15 packaging, and version.');
}

copyNativeJavaSources();
copyNativeXmlResources();
patchStringsXml();
patchAndroidManifest();
patchVariablesGradle();
patchAppBuildGradle();

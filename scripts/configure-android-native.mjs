import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.resolve(process.env.ANDROID_PROJECT_DIR || path.join(rootDir, 'android'));
const templateJavaDir = path.join(rootDir, 'android-native', 'java', 'com', 'cliplens', 'ocr');
const targetJavaDir = path.join(androidDir, 'app', 'src', 'main', 'java', 'com', 'cliplens', 'ocr');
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

function patchAndroidManifest() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing AndroidManifest.xml at ${manifestPath}`);
  }
  let manifest = fs.readFileSync(manifestPath, 'utf8');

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

  const serviceSnippet = [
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
    manifest = manifest.replace('</application>', `${serviceSnippet}\n    </application>`);
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Patched AndroidManifest.xml with MediaProjection service, ML Kit OCR metadata, and permissions.');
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

copyNativeJavaSources();
patchAndroidManifest();
patchVariablesGradle();
patchAppBuildGradle();

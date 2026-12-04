import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import plugins from "expo/config-plugins";

const { IOSConfig, withDangerousMod, withInfoPlist, withXcodeProject } = plugins;

const NAME = "VitalsActivity";
const HERE = path.dirname(fileURLToPath(import.meta.url));
// TransferAttributes.swift is also compiled into the app through the VitalsTailnet pod; both sides must share the exact type.
const SOURCES = [path.join(HERE, "TransferLiveActivity.swift"), path.join(HERE, "..", "ios", "TransferAttributes.swift")];
const FRAMEWORKS = ["SwiftUI", "WidgetKit", "ActivityKit"];
// expo-sharing finds its extension's plist by file name, so a second "Info.plist" would land in its group too.
const PLIST = `${NAME}-Info.plist`;

const q = (value) => `"${value}"`;
const xml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const infoPlist = (displayName) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>$(DEVELOPMENT_LANGUAGE)</string>
	<key>CFBundleDisplayName</key>
	<string>${xml(displayName)}</string>
	<key>CFBundleExecutable</key>
	<string>$(EXECUTABLE_NAME)</string>
	<key>CFBundleIdentifier</key>
	<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleName</key>
	<string>$(PRODUCT_NAME)</string>
	<key>CFBundlePackageType</key>
	<string>$(PRODUCT_BUNDLE_PACKAGE_TYPE)</string>
	<key>CFBundleShortVersionString</key>
	<string>$(MARKETING_VERSION)</string>
	<key>CFBundleVersion</key>
	<string>$(CURRENT_PROJECT_VERSION)</string>
	<key>NSExtension</key>
	<dict>
		<key>NSExtensionPointIdentifier</key>
		<string>com.apple.widgetkit-extension</string>
	</dict>
</dict>
</plist>
`;

const withFiles = (config) =>
  withDangerousMod(config, [
    "ios",
    async (mod) => {
      const dir = path.join(mod.modRequest.platformProjectRoot, NAME);
      fs.mkdirSync(dir, { recursive: true });
      for (const source of SOURCES) fs.copyFileSync(source, path.join(dir, path.basename(source)));
      fs.writeFileSync(path.join(dir, PLIST), infoPlist(mod.name));
      return mod;
    },
  ]);

const withTarget = (config) =>
  withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const objects = project.hash.project.objects;
    const exists = Object.values(objects.PBXNativeTarget ?? {}).some((target) => typeof target === "object" && String(target.name).replace(/"/g, "") === NAME);
    if (exists) return mod;

    const bundleId = mod.ios?.bundleIdentifier;
    if (!bundleId) throw new Error("@vitals/tailnet: the Live Activity needs ios.bundleIdentifier");

    const add = (section, fields, comment) => {
      const uuid = project.generateUuid();
      objects[section] ??= {};
      objects[section][uuid] = { isa: section, ...fields };
      objects[section][`${uuid}_comment`] = comment;
      return { value: uuid, comment };
    };
    const buildFile = (ref, phase, extra = {}) => add("PBXBuildFile", { fileRef: ref.value, fileRef_comment: ref.comment, ...extra }, `${ref.comment} in ${phase}`);
    const groupNamed = (name) => Object.values(objects.PBXGroup).find((group) => typeof group === "object" && String(group.name).replace(/"/g, "") === name);

    const sources = SOURCES.map((source) => path.basename(source)).map((name) =>
      add("PBXFileReference", { lastKnownFileType: "sourcecode.swift", path: q(name), sourceTree: q("<group>") }, name),
    );
    const plist = add("PBXFileReference", { lastKnownFileType: "text.plist.xml", path: q(PLIST), sourceTree: q("<group>") }, PLIST);
    const frameworks = FRAMEWORKS.map((name) =>
      add("PBXFileReference", { lastKnownFileType: "wrapper.framework", name: q(`${name}.framework`), path: q(`System/Library/Frameworks/${name}.framework`), sourceTree: "SDKROOT" }, `${name}.framework`),
    );
    const product = add("PBXFileReference", { explicitFileType: q("wrapper.app-extension"), includeInIndex: 0, path: q(`${NAME}.appex`), sourceTree: "BUILT_PRODUCTS_DIR" }, `${NAME}.appex`);

    const { firstProject, uuid: projectUuid } = project.getFirstProject();
    const group = add("PBXGroup", { children: [...sources, plist], name: NAME, path: NAME, sourceTree: q("<group>") }, NAME);
    objects.PBXGroup[firstProject.mainGroup].children.push(group);
    objects.PBXGroup[firstProject.productRefGroup].children.push(product);
    (groupNamed("Frameworks") ?? objects.PBXGroup[group.value]).children.push(...frameworks);

    const phase = (section, files, comment) => add(section, { buildActionMask: 2147483647, files, runOnlyForDeploymentPostprocessing: 0 }, comment);
    const phases = [
      phase("PBXSourcesBuildPhase", sources.map((ref) => buildFile(ref, "Sources")), "Sources"),
      phase("PBXFrameworksBuildPhase", frameworks.map((ref) => buildFile(ref, "Frameworks")), "Frameworks"),
      phase("PBXResourcesBuildPhase", [], "Resources"),
    ];

    const shared = {
      CODE_SIGN_STYLE: "Automatic",
      CURRENT_PROJECT_VERSION: q(mod.ios?.buildNumber ?? "1"),
      GENERATE_INFOPLIST_FILE: "NO",
      INFOPLIST_FILE: q(`${NAME}/${PLIST}`),
      IPHONEOS_DEPLOYMENT_TARGET: "16.4",
      LD_RUNPATH_SEARCH_PATHS: q("$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks"),
      MARKETING_VERSION: q(mod.version ?? "1.0"),
      PRODUCT_BUNDLE_IDENTIFIER: q(`${bundleId}.activity`),
      PRODUCT_NAME: q("$(TARGET_NAME)"),
      SKIP_INSTALL: "YES",
      SWIFT_EMIT_LOC_STRINGS: "YES",
      SWIFT_VERSION: "5.0",
      TARGETED_DEVICE_FAMILY: q("1"),
    };
    const configs = [
      add("XCBuildConfiguration", { name: "Debug", buildSettings: { ...shared, DEBUG_INFORMATION_FORMAT: "dwarf", SWIFT_ACTIVE_COMPILATION_CONDITIONS: q("DEBUG $(inherited)"), SWIFT_OPTIMIZATION_LEVEL: q("-Onone") } }, "Debug"),
      add("XCBuildConfiguration", { name: "Release", buildSettings: { ...shared, DEBUG_INFORMATION_FORMAT: q("dwarf-with-dsym"), SWIFT_COMPILATION_MODE: "wholemodule" } }, "Release"),
    ];
    const configList = add("XCConfigurationList", { buildConfigurations: configs, defaultConfigurationIsVisible: 0, defaultConfigurationName: "Release" }, `Build configuration list for PBXNativeTarget "${NAME}"`);

    const target = add(
      "PBXNativeTarget",
      {
        buildConfigurationList: configList.value,
        buildConfigurationList_comment: configList.comment,
        buildPhases: phases,
        buildRules: [],
        dependencies: [],
        name: NAME,
        productName: NAME,
        productReference: product.value,
        productReference_comment: product.comment,
        productType: q("com.apple.product-type.app-extension"),
      },
      NAME,
    );
    firstProject.targets.push(target);
    firstProject.attributes.TargetAttributes ??= {};
    firstProject.attributes.TargetAttributes[target.value] = { ProvisioningStyle: "Automatic" };

    const app = IOSConfig.XcodeUtils.getApplicationNativeTarget({ project, projectName: mod.modRequest.projectName });
    const proxy = add("PBXContainerItemProxy", { containerPortal: projectUuid, containerPortal_comment: "Project object", proxyType: 1, remoteGlobalIDString: target.value, remoteInfo: NAME }, "PBXContainerItemProxy");
    app.target.dependencies.push(add("PBXTargetDependency", { target: target.value, target_comment: NAME, targetProxy: proxy.value, targetProxy_comment: proxy.comment }, "PBXTargetDependency"));

    const copyPhases = objects.PBXCopyFilesBuildPhase ?? {};
    const existing = app.target.buildPhases.find((ref) => Number(copyPhases[ref.value]?.dstSubfolderSpec) === 13);
    const embed =
      existing ??
      add("PBXCopyFilesBuildPhase", { buildActionMask: 2147483647, dstPath: q(""), dstSubfolderSpec: 13, files: [], name: q("Embed Foundation Extensions"), runOnlyForDeploymentPostprocessing: 0 }, "Embed Foundation Extensions");
    if (!existing) app.target.buildPhases.push(embed);
    objects.PBXCopyFilesBuildPhase[embed.value].files.push(buildFile(product, "Embed Foundation Extensions", { settings: { ATTRIBUTES: ["RemoveHeadersOnCopy"] } }));
    return mod;
  });

const withLiveActivities = (config) =>
  withInfoPlist(config, (mod) => {
    mod.modResults["NSSupportsLiveActivities"] = true;
    return mod;
  });

export default (config) => withTarget(withFiles(withLiveActivities(config)));

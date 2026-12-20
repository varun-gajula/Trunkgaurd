const { withAppBuildGradle, createRunOncePlugin } = require('@expo/config-plugins');

/**
 * Prevents Ninja/CMake 260-character MAX_PATH failures on Windows by setting a short
 * CMake staging directory (C:/tg) and CMAKE_OBJECT_PATH_MAX=220 so CMake hashes deep
 * autolinked codegen paths into short directories.
 */
const withWindowsCmakeShortPath = (config) => {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      return cfg;
    }

    let contents = cfg.modResults.contents;
    if (!contents.includes('CMAKE_OBJECT_PATH_MAX')) {
      contents = contents.replace(
        /(\nandroid\s*\{[\s\S]*?defaultConfig\s*\{)/,
        `$1\n        externalNativeBuild {\n            cmake {\n                arguments "-DCMAKE_OBJECT_PATH_MAX=220"\n            }\n        }`
      );
    }

    if (!contents.includes('buildStagingDirectory')) {
      contents = contents.replace(
        /(\nandroid\s*\{)/,
        `$1\n    externalNativeBuild {\n        cmake {\n            if (System.getProperty("os.name").toLowerCase().contains("win")) {\n                buildStagingDirectory file("C:/tg")\n            }\n        }\n    }`
      );
    }

    cfg.modResults.contents = contents;
    return cfg;
  });
};

module.exports = createRunOncePlugin(
  withWindowsCmakeShortPath,
  'with-windows-cmake-short-path',
  '1.0.0'
);

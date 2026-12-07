cmake_minimum_required(VERSION 3.22.1)
project(VitalsTerminal LANGUAGES CXX)
set(CMAKE_CXX_STANDARD 20)

# The view draws with ghostty-vt through this JNI bridge.
add_library(ghostty-vt SHARED IMPORTED)
set_target_properties(ghostty-vt PROPERTIES IMPORTED_LOCATION "${CMAKE_CURRENT_SOURCE_DIR}/src/main/jniLibs/${ANDROID_ABI}/libghostty-vt.so")
add_library(vitalsterminal SHARED src/main/cpp/terminal_jni.cpp)
target_include_directories(vitalsterminal PRIVATE src/main/cpp/include)
target_compile_options(vitalsterminal PRIVATE -Wall -Wextra -Werror)
target_link_options(vitalsterminal PRIVATE "-Wl,-z,common-page-size=16384" "-Wl,-z,max-page-size=16384")
target_link_libraries(vitalsterminal PRIVATE ghostty-vt log)

# Nitro's bindings for the view.
add_library(VitalsTerminalNitro SHARED src/main/cpp/cpp-adapter.cpp)
include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/VitalsTerminalNitro+autolinking.cmake)
target_link_libraries(VitalsTerminalNitro android)

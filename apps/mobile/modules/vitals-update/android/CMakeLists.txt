project(VitalsUpdate)
cmake_minimum_required(VERSION 3.9.0)

set(PACKAGE_NAME VitalsUpdate)
set(CMAKE_CXX_STANDARD 20)

add_library(${PACKAGE_NAME} SHARED src/main/cpp/cpp-adapter.cpp)

include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/VitalsUpdate+autolinking.cmake)

target_link_libraries(${PACKAGE_NAME} android)

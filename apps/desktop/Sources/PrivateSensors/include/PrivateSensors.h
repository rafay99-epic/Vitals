#ifndef PRIVATE_SENSORS_H
#define PRIVATE_SENSORS_H

#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/hidsystem/IOHIDEventSystemClient.h>
#include <IOKit/hidsystem/IOHIDServiceClient.h>
#include <libproc.h>
#include <stdint.h>

typedef struct CF_BRIDGED_TYPE(id) __IOHIDEvent * IOHIDEventRef;

IOHIDEventSystemClientRef _Nullable IOHIDEventSystemClientCreate(CFAllocatorRef _Nullable allocator) CF_RETURNS_RETAINED;
void IOHIDEventSystemClientSetMatching(IOHIDEventSystemClientRef _Nonnull client, CFDictionaryRef _Nonnull match);

IOHIDEventRef _Nullable IOHIDServiceClientCopyEvent(IOHIDServiceClientRef _Nonnull service, int64_t type, int32_t options, int64_t timestamp) CF_RETURNS_RETAINED;
double IOHIDEventGetFloatValue(IOHIDEventRef _Nonnull event, int32_t field);

#define VITALS_HID_EVENT_TEMPERATURE 15
#define VITALS_HID_USAGE_PAGE_APPLE_VENDOR 0xff00
#define VITALS_HID_USAGE_TEMPERATURE_SENSOR 5

typedef struct {
    uint8_t  major;
    uint8_t  minor;
    uint8_t  build;
    uint8_t  reserved;
    uint16_t release;
} SMCVersion;

typedef struct {
    uint16_t version;
    uint16_t length;
    uint32_t cpuPLimit;
    uint32_t gpuPLimit;
    uint32_t memPLimit;
} SMCPLimitData;

typedef struct {
    uint32_t dataSize;
    uint32_t dataType;
    uint8_t  dataAttributes;
} SMCKeyInfoData;

typedef struct {
    uint32_t       key;
    SMCVersion     vers;
    SMCPLimitData  pLimitData;
    SMCKeyInfoData keyInfo;
    uint8_t        result;
    uint8_t        status;
    uint8_t        data8;
    uint32_t       data32;
    uint8_t        bytes[32];
} SMCParamStruct;

#define VITALS_SMC_SELECTOR_YPC_EVENT 2
#define VITALS_SMC_CMD_READ_KEY 5
#define VITALS_SMC_CMD_GET_KEY_INFO 9

typedef struct {
    int    valid;
    double cpu_watts;
    double gpu_watts;
    double ane_watts;
} VitalsSoCPower;

void *_Nullable vitals_socpower_create(void);

int vitals_socpower_sample(void *_Nonnull handle, VitalsSoCPower *_Nonnull out);

void vitals_socpower_destroy(void *_Nullable handle);

typedef struct {
    int      valid;
    uint8_t  critical_warning;
    uint16_t temperature_k;
    uint8_t  available_spare;
    uint8_t  available_spare_threshold;
    uint8_t  percentage_used;
    uint64_t data_units_written;
    uint64_t data_units_read;
    uint64_t power_cycles;
    uint64_t power_on_hours;
    uint64_t unsafe_shutdowns;
    uint64_t media_errors;

    uint8_t  trim_known;
    uint8_t  trim_supported;
} VitalsDiskSMART;

int vitals_nvme_smart_read(VitalsDiskSMART *_Nonnull out);

void vitals_install_crash_handlers(const char *_Nonnull log_path);

#endif
